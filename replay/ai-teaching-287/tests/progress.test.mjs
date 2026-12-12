// 4단계: 레슨 진도·퀴즈 채점과 홈·목차·내 정보 진도 연결 — 브라우저·DB 없이(가짜 저장소·가짜 fetch).
// - 퀴즈: 채점·초기화(레슨·수준 바뀜)·세 문제를 다 답했을 때만 저장할 결과, 같은 clientId는 한 번만
// - seen/done 판정: 방문 id 고정·레슨당 seen 한 번, 첫 렌더·스크롤 복원은 done 아님
// - 이어서 하기 대상(안 본 상태 포함)·모듈별 'n/전체'·홈 단추
// - 진도 저장소: 일시 실패는 'unknown'(로그아웃 단정 안 함), 읽기 실패는 다시 시도 가능, 나중에 로그인 확인되면 계정으로,
//   브라우저 저장 실패는 'failed', 세션 세대가 바뀌면 앞 사용자 응답 버림
// - 내 정보 진도 칸: 가짜 /api/me/progress(1-1·1-2 seen, 1-1 done) → 1모듈 '2/4'
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  USER_INPUT_EVENTS,
  continueLessonId,
  countText,
  createDoneWatcher,
  createVisitTracker,
  homeAction,
  moduleProgress,
  newQuizAttempt,
  pickAnswer,
  quizComplete,
  quizKey,
  quizResultToSave,
  quizScore,
  syncQuizAttempt,
} from '../lib/learning-progress.ts';
import { STORAGE_KEYS } from '../lib/learner-store.ts';
import { createProgressStore, meProgressState } from '../lib/progress-store.ts';
import { MeProgressView } from '../components/MeProgressView.ts';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const src = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// 실제 레슨 id 목록과 모듈
const LESSON_IDS = fs
  .readdirSync(path.join(ROOT, 'content/lessons'))
  .flatMap((d) => fs.readdirSync(path.join(ROOT, 'content/lessons', d)))
  .filter((f) => f.endsWith('.json'))
  .map((f) => f.slice(0, -5));
const MODULES = JSON.parse(src('content/curriculum.json')).map((m) => ({ id: m.id, title: m.title }));
const M1_TOTAL = LESSON_IDS.filter((id) => id.startsWith('1-')).length;
// 채점 검사용 세 문제: 레슨 내용(체크 개수)은 장별 개편으로 자주 바뀌므로, 채점 로직 검사는 레슨 파일에 기대지 않고 고정 문제를 써요.
// (2026-12-07: 1~4장 개편(#224)이 문제를 빌려 오던 레슨을 8-1로 옮긴 뒤 8·9장 개편(#227)이 8-1 체크를 2개로 줄여 main이 깨짐)
// 아래 quizKey('1-3', …)는 저장 키 모양만 보는 값이라 그대로 둬요.
const QUIZ = [
  { q: '문제 1', choices: ['가', '나', '다'], answer: 0 },
  { q: '문제 2', choices: ['가', '나', '다'], answer: 1 },
  { q: '문제 3', choices: ['가', '나', '다', '라'], answer: 3 },
];

const T = (d, h = 0) => new Date(Date.UTC(2026, 0, d, h)).toISOString();
const UUID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

// ---------- 가짜 저장소·fetch ----------
function memStorage(init = {}) {
  const m = new Map(Object.entries(init).map(([k, v]) => [k, JSON.stringify(v)]));
  return {
    map: m,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: (k) => void m.delete(k),
    get: (k) => (m.has(k) ? JSON.parse(m.get(k)) : null),
  };
}
/** 읽기는 되고 쓰기는 막힌 저장소(용량 초과 등) */
function readOnlyStorage(init = {}) {
  const s = memStorage(init);
  return { ...s, setItem() { throw new Error('quota'); } };
}
const throwingStorage = {
  getItem() { throw new Error('denied'); },
  setItem() { throw new Error('denied'); },
  removeItem() { throw new Error('denied'); },
};

const TICKET_A = 'a'.repeat(64);
const TICKET_B = 'b'.repeat(64);
const jsonRes = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
/** route(method, url, body) → [status, body] | 'network'(연결 실패) | Promise. 호출 기록을 남겨요. */
function fakeFetch(route) {
  const calls = [];
  const fn = async (url, init) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ url, method: init.method, body });
    const out = await route(init.method, url, body);
    if (out === 'network') throw new TypeError('Failed to fetch');
    return jsonRes(out[0], out[1]);
  };
  fn.calls = calls;
  return fn;
}
const meOut = [200, { user: null }];
const meIn = (loginId = 'tester1') => [200, { user: { loginId, displayName: '테스트' } }];
const profileOf = (loginId, ticket, epoch = 0) => [200, { profile: null, progressEpoch: epoch, startedAt: null, loginId, sessionTicket: ticket }];
const progressOf = (progress, epoch = 0) => [200, { progress, progressEpoch: epoch, startedAt: null }];
/** 직접 풀어 주는 약속 */
function deferred() {
  let resolve;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
}

const SEEN_TWO = { '1-1': { seenAt: T(1), doneAt: T(1, 1) }, '1-2': { seenAt: T(2), doneAt: null } };

// ---------- 퀴즈 ----------
test('퀴즈: 고르면 그 답으로 채점하고, 한 번 고른 문제는 바뀌지 않음', () => {
  let a = newQuizAttempt(quizKey('1-3', 'beginner'), QUIZ.length);
  assert.equal(QUIZ.length, 3);
  const wrong = (QUIZ[0].answer + 1) % QUIZ[0].choices.length;
  a = pickAnswer(a, 0, wrong, QUIZ);
  assert.equal(a.picks[0], wrong);
  const again = pickAnswer(a, 0, QUIZ[0].answer, QUIZ);
  assert.equal(again, a, '이미 답한 문제는 그대로');
  assert.equal(pickAnswer(a, 1, 99, QUIZ), a, '없는 보기는 무시');
  assert.equal(pickAnswer(a, 7, 0, QUIZ), a, '없는 문제는 무시');
  a = pickAnswer(a, 1, QUIZ[1].answer, QUIZ);
  assert.deepEqual(quizScore(a, QUIZ), { correct: 1, total: 3 });
  assert.equal(quizComplete(a), false);
  a = pickAnswer(a, 2, QUIZ[2].answer, QUIZ);
  assert.equal(quizComplete(a), true);
  assert.deepEqual(quizScore(a, QUIZ), { correct: 2, total: 3 });
});

test('퀴즈: 레슨·수준이 바뀌면 답 상태를 처음부터', () => {
  let a = newQuizAttempt(quizKey('1-3', 'beginner'), 3);
  a = pickAnswer(a, 0, 0, QUIZ);
  assert.equal(syncQuizAttempt(a, quizKey('1-3', 'beginner'), 3), a, '같은 레슨·수준이면 그대로');
  for (const key of [quizKey('1-3', 'advanced'), quizKey('1-4', 'beginner')]) {
    const b = syncQuizAttempt(a, key, 3);
    assert.notEqual(b, a);
    assert.deepEqual(b.picks, [null, null, null], key);
  }
  assert.deepEqual(syncQuizAttempt(null, 'x', 3).picks, [null, null, null]);
});

test('퀴즈: 세 문제를 다 답했을 때만 저장할 결과가 생기고, clientId는 그 시도의 값', () => {
  const info = { clientId: UUID(7), lessonId: '1-3', level: 'beginner', at: T(3) };
  let a = newQuizAttempt(quizKey('1-3', 'beginner'), 3);
  for (let i = 0; i < 3; i++) {
    assert.equal(quizResultToSave(a, QUIZ, info), null, `${i}문제만 답하면 저장 안 함`);
    a = pickAnswer(a, i, QUIZ[i].answer, QUIZ);
  }
  assert.deepEqual(quizResultToSave(a, QUIZ, info), { ...info, correct: 3, total: 3 });
  // 같은 시도를 다시 계산해도(재렌더·재시도) 같은 결과·같은 id
  assert.deepEqual(quizResultToSave(a, QUIZ, info), quizResultToSave(a, QUIZ, info));
});

test('퀴즈 화면: 실제 레슨만 저장하고, 완료 때 한 번(clientId·시각은 ref에 고정)', () => {
  const quiz = src('app/learn/[lesson]/QuizSection.tsx');
  const body = src('app/learn/[lesson]/LessonBody.tsx');
  const fromQuery = src('app/learn/[lesson]/LessonFromQuery.tsx');
  const page = src('app/learn/[lesson]/page.tsx');
  assert.match(quiz, /^'use client';/);
  // clientId는 시도(key)마다 ref에 한 번 만들고, 저장 시각도 처음 한 번만 정해요.
  assert.match(quiz, /fixed\.current = \{ key, clientId: newUuid\(\), at: null \}/);
  assert.match(quiz, /if \(!f\.at\) f\.at = /);
  // 세 문제 완료 + record일 때만, 같은 key에 한 번
  assert.match(quiz, /if \(!record \|\| !complete \|\| sentFor\.current === key\) return;\s*sentFor\.current = key;/);
  assert.match(quiz, /quizResultToSave\(attempt, quiz, \{ clientId: f\.clientId/);
  // 레슨·수준이 바뀌면 처음부터(key)
  assert.match(body, /<QuizSection key=\{`\$\{lesson\.id\}:\$\{level\}`\}[^>]*record=\{record\}/);
  assert.match(body, /record = false/);
  assert.match(fromQuery, /<LessonBody \{\.\.\.props\} level=\{level\} profile=\{profile\} record \/>/);
  // fallback은 record 없이
  assert.match(page, /fallback=\{<LessonBody \{\.\.\.shared\} level=\{DEFAULT_LEVEL\} profile=\{null\} \/>\}/);
  // 해설(why)은 고른 뒤 바로(펼치기 없음)
  assert.ok(!/<details/.test(quiz) && !/<details/.test(body.slice(body.indexOf('<QuizSection'))));
  assert.match(quiz, /\{u\(q\.why\)\}/);
});

// ---------- seen / done 판정 ----------
test('방문: 같은 레슨이면 visitId 고정·seen은 한 번, 레슨이 바뀌면 새 방문', () => {
  let n = 0;
  const v = createVisitTracker(() => UUID(++n));
  const id1 = v.visitFor('1-1');
  assert.equal(v.visitFor('1-1'), id1, '재렌더에도 같은 id');
  assert.equal(v.takeSeen('1-1'), true);
  assert.equal(v.takeSeen('1-1'), false, '같은 방문에서 두 번째는 안 보냄(Strict 모드 재실행 포함)');
  assert.equal(v.visitFor('1-1'), id1);
  const id2 = v.visitFor('1-2');
  assert.notEqual(id2, id1);
  assert.equal(v.takeSeen('1-2'), true);
  assert.equal(v.takeSeen('1-2'), false);
});

test('done 판정: 첫 렌더에 보임·스크롤 복원·짧은 화면은 기록 안 함, 입력 뒤 새로 보이면 한 번', () => {
  // 첫 렌더부터 끝이 보임(짧은 화면): 입력이 없으니 기록 안 함, 입력이 와도 계속 보이는 중이면 기록 안 함
  const shortScreen = createDoneWatcher();
  assert.equal(shortScreen.onEndVisible(true), false);
  shortScreen.onUserInput();
  assert.equal(shortScreen.onEndVisible(true), false);

  // 뒤로 가기 스크롤 복원: 안 보임 → (입력 없이) 보임 → 기록 안 함
  const restored = createDoneWatcher();
  assert.equal(restored.onEndVisible(false), false);
  assert.equal(restored.onEndVisible(true), false);
  // 그 뒤 사용자가 움직여 벗어났다가 다시 들어오면 기록
  restored.onUserInput();
  assert.equal(restored.onEndVisible(false), false);
  assert.equal(restored.onEndVisible(true), true);

  // 보통: 입력 → 끝이 새로 보임 → 한 번만
  const w = createDoneWatcher();
  w.onEndVisible(false);
  w.onUserInput();
  assert.equal(w.onEndVisible(true), true);
  assert.equal(w.onEndVisible(false), false);
  assert.equal(w.onEndVisible(true), false, '한 번만');
  // 저장 실패면 다음 진입에서 다시
  w.reset();
  w.onEndVisible(false);
  assert.equal(w.onEndVisible(true), true);

  // scroll 이벤트는 복원 때도 생겨서 사용자 입력으로 보지 않아요
  assert.ok(!USER_INPUT_EVENTS.includes('scroll'));
  for (const ev of ['wheel', 'touchstart', 'keydown']) assert.ok(USER_INPUT_EVENTS.includes(ev), ev);
});

test('레슨 기록 화면: 실제 레슨에서만 seen(마운트 visitId)·done(입력 뒤 끝 표시 또는 버튼)', () => {
  const tracker = src('app/learn/[lesson]/LessonTracker.tsx');
  const fromQuery = src('app/learn/[lesson]/LessonFromQuery.tsx');
  const page = src('app/learn/[lesson]/page.tsx');
  assert.match(fromQuery, /<LessonTracker lessonId=\{props\.lesson\.id\} \/>/);
  assert.ok(!/LessonTracker/.test(page), 'page(fallback 쪽)에는 기록 컴포넌트가 없음');
  // seen은 LessonFromQuery의 useLessonVisit이 보내요(6단계: 내용 변경 표시 판정값도 같은 방문에서 받아요).
  const visit = src('app/learn/[lesson]/useLessonVisit.ts');
  assert.match(fromQuery, /const visit = useLessonVisit\(props\.lesson\.id\)/);
  assert.match(visit, /if \(!visits\.current\) visits\.current = createVisitTracker\(newUuid\)/);
  assert.match(visit, /if \(!v\.takeSeen\(lessonId\)\) return;\s*const visitId = v\.visitFor\(lessonId\);\s*void store\s*\.markSeenVisit\(lessonId, visitId\)/);
  assert.ok(!/markSeen/.test(tracker), 'seen은 한 곳(useLessonVisit)에서만 보내요');
  assert.match(tracker, /for \(const ev of USER_INPUT_EVENTS\) window\.addEventListener\(ev, onInput/);
  assert.match(tracker, /new IntersectionObserver/);
  assert.match(tracker, /watcher\.onEndVisible\(e\.isIntersecting\)/);
  assert.match(tracker, /onClick=\{\(\) => void markDone\(\)\}/);
  // 실패하면 버튼을 다시 누를 수 있어요
  assert.match(tracker, /r === 'saved' \? 'idle' : 'failed'/);
});

// ---------- 이어서 하기·모듈 진도 ----------
test('이어서 하기: 가장 최근 seenAt 레슨, 안 봤으면 첫 레슨', () => {
  assert.equal(continueLessonId({}, LESSON_IDS), '1-1', '아무것도 안 봄 → 첫 레슨');
  assert.equal(continueLessonId(SEEN_TWO, LESSON_IDS), '1-2');
  assert.equal(continueLessonId({ ...SEEN_TWO, '2-3': { seenAt: T(5), doneAt: null } }, LESSON_IDS), '2-3');
  assert.equal(continueLessonId({ '1-3': { seenAt: T(9), doneAt: null }, '1-4': { seenAt: T(4), doneAt: null } }, LESSON_IDS), '1-3', '최근 본 것이 기준(번호 순서 아님)');
  assert.equal(continueLessonId({ '9-9': { seenAt: T(9), doneAt: null } }, LESSON_IDS), '1-1', '없는 레슨 기록은 무시');
  assert.equal(continueLessonId({}, []), null);
});

test('모듈 진도·홈 단추: 설정 없음 → 시작하기, 설정 있음 → 이어서 하기와 n/전체', () => {
  const counts = moduleProgress(SEEN_TWO, LESSON_IDS);
  const m1 = counts.find((c) => c.module === 1);
  assert.deepEqual(m1, { module: 1, seen: 2, done: 1, total: M1_TOTAL });
  assert.equal(countText(m1), `2/${M1_TOTAL}`);
  assert.equal(countText(counts.find((c) => c.module === 2)), `0/${LESSON_IDS.filter((x) => x.startsWith('2-')).length}`);

  assert.deepEqual(homeAction(false, SEEN_TWO, LESSON_IDS), { kind: 'start', href: '/start' });
  const go = homeAction(true, SEEN_TWO, LESSON_IDS);
  assert.equal(go.kind, 'continue');
  assert.equal(go.href, '/learn/1-2');
  assert.equal(countText(go.counts.find((c) => c.module === 1)), `2/${M1_TOTAL}`);
  const fresh = homeAction(true, {}, LESSON_IDS);
  assert.equal(fresh.href, '/learn/1-1', '설정만 있고 안 봄 → 첫 레슨');
  const unknown = homeAction(true, null, LESSON_IDS);
  assert.equal(unknown.href, '/learn/1-1');
  assert.equal(unknown.counts, null, '진도를 못 읽었으면 진도 표시 없음');
});

// ---------- 내 정보 진도 칸 ----------
test('내 정보 진도 칸: 가짜 /api/me/progress(1-1·1-2 seen, 1-1 done) → 1모듈 2/전체', async () => {
  const f = fakeFetch((m, url) =>
    url === '/api/me/progress'
      ? progressOf(SEEN_TWO)
      : url === '/api/me/profile'
        ? [200, { profile: null, progressEpoch: 0, startedAt: null, loginId: 'tester1', sessionTicket: 'a'.repeat(64) }]
        : [404, {}],
  );
  const state = await meProgressState(f);
  assert.equal(state.status, 'ready');
  assert.deepEqual(f.calls.map((c) => `${c.method} ${c.url}`), ['GET /api/me/profile', 'GET /api/me/progress', 'GET /api/me/profile']);
  const html = renderToStaticMarkup(createElement(MeProgressView, { state, modules: MODULES, lessonIds: LESSON_IDS }));
  assert.match(html, new RegExp(`data-module-progress="1"[^>]*>2/${M1_TOTAL}<`));
  assert.match(html, new RegExp(`1장 레슨 ${M1_TOTAL}개 중 2개를 봤어요`));
  assert.match(html, new RegExp(`레슨 ${LESSON_IDS.length}개 중 2개를 봤고, 1개는 끝까지 봤어요`));
  assert.match(html, new RegExp(`1장 ${MODULES[0].title}`));
});

test('내 정보 진도 칸: 일시 실패는 다시 불러오기, 401은 로그인 풀림(빈 진도로 그리지 않음)', async () => {
  for (const [out, want] of [
    [[500, { error: 'x' }], 'error'],
    ['network', 'error'],
    [[401, { error: 'x' }], 'logged-out'],
  ]) {
    const state = await meProgressState(fakeFetch(() => out));
    assert.equal(state.status, want);
    const html = renderToStaticMarkup(createElement(MeProgressView, { state, modules: MODULES, lessonIds: LESSON_IDS, onRetry: () => {} }));
    assert.ok(!/data-module-progress/.test(html), '진도 숫자를 그리지 않음');
    if (want === 'error') assert.match(html, /다시 불러오기/);
  }
  const loading = renderToStaticMarkup(createElement(MeProgressView, { state: { status: 'loading' }, modules: MODULES, lessonIds: LESSON_IDS }));
  assert.match(loading, /불러오고 있어요/);
  const me = src('app/me/page.tsx');
  assert.match(me, /<MeProgress modules=\{modules\} lessonIds=\{lessonIds\} \/>/);
  assert.match(src('components/MeProgress.tsx'), /^'use client';/);
});

// ---------- 진도 저장소 ----------
test('저장소: 로그인 전이면 브라우저 진도, seen·done을 브라우저에 쓰고 화면 값도 바뀜', async () => {
  const storage = memStorage({ [STORAGE_KEYS.progress]: { '1-1': { seenAt: T(1), doneAt: null } } });
  const f = fakeFetch((m, url) => (url === '/api/auth/me' ? meOut : [500, {}]));
  const store = createProgressStore({ storage, fetch: f, now: () => T(3) });
  const s = await store.load();
  assert.equal(s.status, 'ready');
  assert.equal(s.auth, 'out');
  assert.deepEqual(Object.keys(s.progress), ['1-1']);
  assert.ok(!f.calls.some((c) => c.url.startsWith('/api/me/')), '로그인 전에는 /api/me/*를 부르지 않음(401 콘솔 없음)');
  assert.equal(await store.markSeen('1-2', UUID(1)), 'saved');
  assert.equal(await store.markDone('1-2'), 'saved');
  assert.deepEqual(storage.get(STORAGE_KEYS.progress)['1-2'], { seenAt: T(3), doneAt: T(3) });
  assert.deepEqual(store.getSnapshot().progress['1-2'], { seenAt: T(3), doneAt: T(3) });
  const quiz = { clientId: UUID(2), lessonId: '1-2', level: 'beginner', correct: 2, total: 3, at: T(3) };
  assert.equal(await store.addQuiz(quiz), 'saved');
  assert.equal(await store.addQuiz(quiz), 'saved', '같은 clientId 재시도');
  assert.equal(storage.get(STORAGE_KEYS.quiz).length, 1, '한 번만 남음');
});

test('(a) /api/auth/me·/api/me/profile 일시 실패는 로그아웃이 아니라 unknown, 다음 load에서 다시 확인', async () => {
  const storage = memStorage({ [STORAGE_KEYS.progress]: { '1-1': { seenAt: T(1), doneAt: null } } });
  for (const failing of [
    (url) => (url === '/api/auth/me' ? 'network' : null),
    (url) => (url === '/api/auth/me' ? [503, {}] : null),
    (url) => (url === '/api/auth/me' ? meIn() : url === '/api/me/profile' ? [502, {}] : null),
    (url) => (url === '/api/auth/me' ? meIn() : url === '/api/me/profile' ? 'network' : null),
  ]) {
    let broken = true;
    const f = fakeFetch((m, url) => {
      if (broken) {
        const out = failing(url);
        if (out) return out;
      }
      if (url === '/api/auth/me') return meIn();
      if (url === '/api/me/profile') return profileOf('tester1', TICKET_A);
      if (url === '/api/me/progress') return progressOf(SEEN_TWO);
      return [404, {}];
    });
    const store = createProgressStore({ storage, fetch: f });
    const s = await store.load();
    assert.equal(s.auth, 'unknown');
    assert.equal(s.status, 'error');
    assert.deepEqual(s.progress, {}, '브라우저 진도를 로그인 전 값으로 보여 주지 않음');
    broken = false;
    const again = await store.load(); // 다음 화면 이동
    assert.equal(again.auth, 'in');
    assert.equal(again.status, 'ready');
    assert.deepEqual(Object.keys(again.progress).sort(), ['1-1', '1-2']);
  }
});

test('(b) /api/me/progress 읽기 실패는 빈 진도로 두지 않고 다시 시도 가능', async () => {
  let progressStatus = 500;
  const f = fakeFetch((m, url) => {
    if (url === '/api/auth/me') return meIn();
    if (url === '/api/me/profile') return profileOf('tester1', TICKET_A);
    if (url === '/api/me/progress') return progressStatus === 200 ? progressOf(SEEN_TWO) : progressStatus === 0 ? 'network' : [progressStatus, {}];
    return [404, {}];
  });
  const store = createProgressStore({ storage: memStorage(), fetch: f });
  let s = await store.load();
  assert.equal(s.status, 'error', '5xx → error(ready 아님)');
  assert.equal(s.auth, 'in');
  assert.equal(homeAction(true, s.status === 'ready' ? s.progress : null, LESSON_IDS).counts, null, '홈은 진도를 0으로 그리지 않음');
  progressStatus = 0;
  s = await store.load();
  assert.equal(s.status, 'error', '연결 실패도 error');
  progressStatus = 200;
  s = await store.load();
  assert.equal(s.status, 'ready');
  assert.equal(countText(moduleProgress(s.progress, LESSON_IDS)[0]), `2/${M1_TOTAL}`);
});

test('(c) 처음엔 unknown이어도 나중에 로그인이 확인되면 그 뒤 쓰기는 계정으로(세션 티켓·epoch)', async () => {
  let authUp = false;
  const storage = memStorage();
  const f = fakeFetch((m, url, body) => {
    if (url === '/api/auth/me') return authUp ? meIn() : 'network';
    if (url === '/api/me/profile') return profileOf('tester1', TICKET_A, 3);
    if (url === '/api/me/progress' && m === 'GET') return progressOf({}, 3);
    if (url === '/api/me/progress' && m === 'POST') return [200, { lessonId: body.lessonId, progress: { seenAt: T(4), doneAt: body.done ? T(4) : null } }];
    return [404, {}];
  });
  const store = createProgressStore({ storage, fetch: f });
  await store.load();
  assert.equal(store.getSnapshot().auth, 'unknown');
  // 모르는 동안의 쓰기: 다시 확인하고도 모르면 어디에도 쓰지 않고 failed
  assert.equal(await store.markDone('1-1'), 'failed');
  assert.equal(storage.get(STORAGE_KEYS.progress), null, '브라우저에 쓰지 않음');
  assert.ok(!f.calls.some((c) => c.method === 'POST'));
  // 로그인이 확인되면 계정으로
  authUp = true;
  assert.equal(await store.markDone('1-1'), 'saved');
  const post = f.calls.find((c) => c.method === 'POST');
  assert.deepEqual(post.body, { lessonId: '1-1', done: true, epoch: 3, ticket: TICKET_A });
  assert.equal(storage.get(STORAGE_KEYS.progress), null);
  assert.equal(store.getSnapshot().progress['1-1'].doneAt, T(4));
});

test('(d) 브라우저 저장 실패는 failed(다 봤어요를 다시 누를 수 있음), 막힌 저장소도 오류 없이', async () => {
  for (const storage of [readOnlyStorage(), throwingStorage, null]) {
    const store = createProgressStore({ storage, fetch: fakeFetch(() => meOut) });
    const s = await store.load();
    assert.equal(s.status, 'ready');
    assert.deepEqual(s.progress, {});
    assert.equal(await store.markDone('1-1'), 'failed');
    assert.equal(await store.markSeen('1-1', UUID(1)), 'failed');
    assert.equal(await store.addQuiz({ clientId: UUID(2), lessonId: '1-1', level: 'beginner', correct: 1, total: 3, at: T(1) }), 'failed');
    assert.equal(store.getSnapshot().progress['1-1'], undefined, '저장 못 한 값을 화면에 넣지 않음');
  }
  // 이미 끝낸 기록이 있는 저장소에서 쓰기만 막히면: 기존 값이 있으니 done은 saved로 봐도 돼요
  const prior = readOnlyStorage({ [STORAGE_KEYS.progress]: { '1-1': { seenAt: T(1), doneAt: T(1) } } });
  const store = createProgressStore({ storage: prior, fetch: fakeFetch(() => meOut) });
  await store.load();
  assert.equal(await store.markDone('1-1'), 'saved');
  assert.equal(await store.markSeen('1-1', UUID(3)), 'failed', '새 seenAt을 못 썼으면 failed');
});

const tick = () => new Promise((r) => setTimeout(r, 0));

/** A로 로그인해 진도를 읽은 저장소. 이후 A의 진도 GET은 slow가 풀릴 때까지 멈춰요. who()로 지금 쿠키 주인을 바꿔요. */
async function storeLoggedInAsA() {
  const slow = deferred();
  let who = 'A';
  let firstGet = true;
  const f = fakeFetch((m, url, body) => {
    if (url === '/api/auth/me') return who === 'out' ? meOut : meIn(who === 'A' ? 'usera1' : 'userb1');
    if (url === '/api/me/profile') {
      if (who === 'out') return [401, { error: 'x' }];
      return who === 'A' ? profileOf('usera1', TICKET_A) : profileOf('userb1', TICKET_B);
    }
    if (url === '/api/me/progress' && m === 'GET') {
      if (who === 'A' && firstGet) {
        firstGet = false;
        return progressOf({ '1-3': { seenAt: T(3), doneAt: null } });
      }
      if (who === 'A') return slow.promise.then(() => progressOf({ '3-5': { seenAt: T(9), doneAt: T(9) } }));
      if (who === 'out') return [401, { error: 'x' }];
      return progressOf({ '2-1': { seenAt: T(1), doneAt: null } });
    }
    if (url === '/api/me/progress' && m === 'POST') {
      // 쿠키가 B로 바뀌었으면 A ticket 쓰기는 409 account_mismatch, 로그아웃이면 401
      if (who === 'out') return [401, { error: 'x' }];
      if (body.ticket === TICKET_A && who !== 'A') return [409, { error: 'account_mismatch' }];
      return [200, { lessonId: body.lessonId, progress: { seenAt: T(2), doneAt: null } }];
    }
    return [404, {}];
  });
  const storage = memStorage({ [STORAGE_KEYS.progress]: { '1-4': { seenAt: T(1), doneAt: null } } });
  const store = createProgressStore({ storage, fetch: f });
  const s = await store.load();
  assert.equal(s.auth, 'in');
  assert.deepEqual(Object.keys(s.progress), ['1-3']);
  return { store, slow, f, setWho: (w) => (who = w) };
}

test('세션 세대: 다른 계정으로 바뀌면 앞 계정에 대한 진행 중 진도 응답은 반영하지 않음', async () => {
  const { store, slow, setWho } = await storeLoggedInAsA();
  const genA = store.getSnapshot().generation;
  const refreshA = store.load(); // 화면 이동: A로 다시 읽는 중(진도 GET이 멈춤)
  await tick();
  await tick();
  setWho('B'); // 다른 탭에서 B로 로그인
  // A 세션으로 보낸 쓰기 → 409 account_mismatch → 대기 쓰기 버림·세대 올림·다시 읽기(B)
  assert.equal(await store.markSeen('1-2', UUID(5)), 'dropped');
  await store.load();
  assert.ok(store.getSnapshot().generation > genA, '세대가 올라감');
  assert.deepEqual(Object.keys(store.getSnapshot().progress), ['2-1'], 'B 진도');
  // 이제 A의 늦은 응답이 와도 반영하지 않아요
  slow.resolve();
  await refreshA;
  await tick();
  const s = store.getSnapshot();
  assert.deepEqual(Object.keys(s.progress), ['2-1'], 'A의 늦은 응답(3-5)·A의 이전 진도(1-3)가 보이지 않음');
  assert.equal(s.auth, 'in');
});

test('세션 세대: 로그아웃(401)이 확인되면 앞 계정의 진행 중 응답을 버리고 이 브라우저 진도만', async () => {
  const { store, slow, setWho } = await storeLoggedInAsA();
  const refreshA = store.load();
  await tick();
  await tick();
  setWho('out');
  assert.equal(await store.markDone('1-3'), 'dropped', '401이면 버림');
  const out = await store.load();
  assert.equal(out.auth, 'out');
  slow.resolve();
  await refreshA;
  await tick();
  assert.deepEqual(Object.keys(store.getSnapshot().progress), ['1-4'], '로그아웃이면 이 브라우저 진도만(A 진도 없음)');
});

test('세션 세대: 같은 사용자 안에서는 나중 쓰기가 이김(늦게 온 읽기가 방금 쓴 done을 되돌리지 않음)', async () => {
  const slow = deferred();
  let gets = 0;
  const f = fakeFetch((m, url, body) => {
    if (url === '/api/auth/me') return meIn('usera1');
    if (url === '/api/me/profile') return profileOf('usera1', TICKET_A);
    if (url === '/api/me/progress' && m === 'GET') {
      gets += 1;
      if (gets === 1) return progressOf({ '1-1': { seenAt: T(1), doneAt: null } });
      return slow.promise.then(() => progressOf({ '1-1': { seenAt: T(1), doneAt: null } }));
    }
    if (url === '/api/me/progress' && m === 'POST') return [200, { lessonId: body.lessonId, progress: { seenAt: T(1), doneAt: T(5) } }];
    return [404, {}];
  });
  const store = createProgressStore({ storage: memStorage(), fetch: f });
  await store.load();
  const refresh = store.load();
  await tick();
  await tick();
  assert.equal(await store.markDone('1-1'), 'saved');
  slow.resolve();
  await refresh;
  assert.equal(store.getSnapshot().progress['1-1'].doneAt, T(5));
});

test('저장소: 409 epoch_mismatch면 버리고(dropped) 다시 읽어 새 epoch 진도로 바꿈', async () => {
  let epoch = 0;
  const f = fakeFetch((m, url, body) => {
    if (url === '/api/auth/me') return meIn('usera1');
    if (url === '/api/me/profile') return profileOf('usera1', TICKET_A, epoch);
    if (url === '/api/me/progress' && m === 'GET') return epoch === 0 ? progressOf({ '1-1': { seenAt: T(1), doneAt: T(1) } }, 0) : progressOf({}, 1);
    if (url === '/api/me/progress' && m === 'POST') return body.epoch === epoch ? [200, { lessonId: body.lessonId, progress: { seenAt: T(2), doneAt: null } }] : [409, { error: 'epoch_mismatch', progressEpoch: epoch }];
    return [404, {}];
  });
  const store = createProgressStore({ storage: memStorage(), fetch: f });
  await store.load();
  epoch = 1; // 다른 기기에서 진도 초기화
  assert.equal(await store.markSeen('1-2', UUID(8)), 'dropped');
  await store.load();
  assert.deepEqual(store.getSnapshot().progress, {}, '초기화된 진도로 바뀜(합치지 않음)');
  assert.equal(await store.markSeen('1-2', UUID(9)), 'saved');
  assert.equal(f.calls.filter((c) => c.method === 'POST').at(-1).body.epoch, 1);
});
