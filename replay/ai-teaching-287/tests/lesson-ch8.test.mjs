// 8장 레슨(8-1~8-4, 직접 만들기) 검사. 2026-12-06 개편: 만든 웹페이지를 내 컴퓨터와 GitHub 양쪽에서 열고, 배포(공개)는 선택.
// - 네 레슨 모두 형식 3 스키마·분량·금지 표현·구조(연속 문단·비문단 요소) 검사를 통과해요.
// - 흐름: 8-1 만들 것 정하기 → 8-2 VS Code 폴더에 저장해 내 컴퓨터에서 열기(5-3·5-6)
//   → 8-3 GitHub 비공개 저장소에 push(5-9)하고 Codespaces에서 열기, 로컬과 비교 → 8-4 고치고 커밋·push, 되돌리기(5-7), 마지막 소제목 '(선택) 웹 주소로 공개하기'(5-12).
// - 실습은 로컬(8-2)과 GitHub(8-3·8-4)을 둘 다 해 보게 해요. 학습자 화면에 '해 보기'라는 말은 쓰지 않아요(칸 이름은 '실습').
// - 도식은 흐름이 있는 8-3(push → 저장소 → Codespace → 브라우저 flow)·8-4(고치고 다시 올리기 cycle)에만 있어요.
// - 진도는 되돌리지 않아요: id 그대로, 8-2~8-4는 2026-12-06 major + summary, 8-1은 안내만 고쳐 minor.
// - 2026-12-06 '핵심+장단점+따라 하기'(6~9장 구성): 레슨마다 장단점(proscons, 드는 것 cost에 요금·토큰·대기 시간·보안),
//   실습 있는 레슨은 따라 하기(walkthrough — 본문이나 practice.walkthrough), 체크는 판단이 필요한 1~2문제, 본문 v3 문단 규칙(경고 0).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LessonV3View, walkthroughView } from '../app/learn/[lesson]/LessonV3View.ts';
import { LEVELS, isLessonV3, validateLesson } from '../lib/curriculum.ts';
import { glossaryIds } from '../lib/glossary.ts';
import { isV3BodyLesson, lessonStyleProblems, v3BodyWarnings, v3StructureProblems } from '../lib/lesson-style.ts';
import { v3Sections } from '../lib/lesson-view.ts';
import { loadIconNames } from './helpers/icons.mjs';
import { assertDiagramDetail, updatesBeforeDetail } from './helpers/diagram-detail.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const lessonOf = (id) => JSON.parse(read(`content/lessons/8/${id}.json`));
const IDS = ['8-1', '8-2', '8-3', '8-4'];
const CH8 = IDS.map(lessonOf);
const GLOSSARY = JSON.parse(read('content/glossary.json'));
const GLOSSARY_IDS = glossaryIds(GLOSSARY);
const ICONS = loadIconNames();
const NON_PARAGRAPH = ['list', 'steps', 'table', 'callout', 'proscons', 'walkthrough'];
const blocksOf = (l, type) => l.sections.flatMap((s) => s.paragraphs.filter((b) => typeof b === 'object' && b.type === type));
/** 학습자에게 보이는 레슨 글(변경 기록 updates는 예전 제목을 그대로 남겨서 빼요) */
const bodyText = (l) => JSON.stringify({ ...l, updates: undefined });

test('8장 네 레슨은 형식 3이고 스키마·분량·금지 표현·구조 검사를 통과한다(id·순서 그대로)', () => {
  assert.deepEqual(
    CH8.map((l) => [l.id, l.module]),
    IDS.map((id) => [id, 8]),
  );
  for (const l of CH8) {
    assert.equal(l.format, 3, l.id);
    assert.ok(isLessonV3(l), l.id);
    assert.deepEqual(validateLesson(l, GLOSSARY_IDS, ICONS), [], l.id);
    assert.deepEqual(lessonStyleProblems(l), [], l.id);
    assert.deepEqual(v3StructureProblems(l), [], l.id);
    for (const key of ['summary', 'byLevel', 'diagram']) assert.equal(l[key], undefined, `${l.id}: ${key} 없음`);
  }
});

test("8장 학습자 화면에 '해 보기'가 없다(칸 이름은 '실습')", () => {
  for (const l of CH8) {
    assert.doesNotMatch(bodyText(l), /해 ?보기/, `${l.id}: 본문`);
    for (const lv of LEVELS) {
      const html = renderToStaticMarkup(h(LessonV3View, { lesson: l, level: lv }));
      assert.doesNotMatch(html, /해 ?보기/, `${l.id} ${lv}: 화면`);
    }
  }
});

test('8장 장 요약: 로컬과 GitHub에서 실행, 공개는 선택', () => {
  const ch8 = JSON.parse(read('content/curriculum.json')).find((m) => m.id === 8);
  assert.equal(ch8.title, '직접 만들기');
  assert.equal(ch8.summary, '내 첫 웹페이지 만들기: 로컬과 GitHub에서 실행(공개는 선택)');
  // 8-1(본문 v3 본보기): 공개가 선택이라는 안내는 덧붙임(aside) 한 줄
  assert.match(lessonOf('8-1').aside, /^인터넷 공개는 선택이에요\./);
});

test('8-1은 본문 v3 본보기: 시안 문장 그대로 도입·부탁 비교·덧붙임·두 칸 비교·흐름', () => {
  const l = lessonOf('8-1');
  assert.ok(isV3BodyLesson(l), 'V3_BODY_LESSONS에 8-1');
  assert.deepEqual(v3BodyWarnings(l), []);
  assert.deepEqual(l.why, [
    'AI는 비어 있는 부분을 짐작으로 채워요. 그래서 부탁이 넓을수록 원하지 않은 것이 붙어 나와요. 이 레슨에서는 만들 것을 작게 정해서, 부탁은 짧고 확인은 쉽게 만드는 법을 익혀요.',
  ]);
  assert.deepEqual(
    l.lead_compare.rows.map((r) => [r.label, r.text, r.note, r.tone]),
    [
      ['넓은 부탁', '사이트 만들어 줘', '무엇을 넣을지 AI가 정함', 'plain'],
      ['좁은 부탁', '이번 달 독서 모임 안내 한 장. 날짜, 장소, 읽을 책만 보여 줘.', '결과를 바로 맞춰 볼 수 있음', 'good'],
    ],
  );
  assert.equal(l.aside, '인터넷 공개는 선택이에요. 이 장 마지막에 고르고, 안 해도 끝까지 갈 수 있어요.');
  assert.deepEqual(
    v3Sections(l, 'beginner').map(({ section }) => section.title),
    ['첫 작품의 적정 크기', '파일 하나로 되는 페이지', '만들기 전에 적어 둘 세 줄'],
  );
  assert.deepEqual(l.sections[0].paragraphs, [
    '화면 하나, 할 일 하나면 충분해요. 독서 모임 사이트를 만들다 가입, 게시판, 투표까지 넣으려 하면 무엇부터 부탁할지 막막해져요.',
    {
      type: 'pair',
      left: { label: '처음 생각', title: '독서 모임 사이트', items: ['회원 가입', '후기 게시판', '날짜 투표'] },
      right: { label: '줄인 뒤', title: '이번 달 안내 한 장', items: ['날짜', '장소', '이번 달 책'] },
    },
    '작게 끝까지 만들어 봐야 이 한 바퀴를 직접 겪어요.',
    { type: 'flow', steps: ['부탁', '확인', '고치기'] },
  ]);
  // 화면: 도입 첫 문장 굵게, 부탁 비교·목차·덧붙임·두 칸 비교·흐름
  const html = renderToStaticMarkup(h(LessonV3View, { lesson: l, level: 'beginner' }));
  assert.match(html, /<strong>AI는 비어 있는 부분을 짐작으로 채워요\.<\/strong>/);
  for (const cls of ['v3-ask', 'v3-toc', 'v3-aside']) assert.ok(html.includes(cls), cls);
  assert.match(html, /<strong>화면 하나, 할 일 하나면 충분해요\.<\/strong>/);
});

test('8장은 줄글만 잇지 않는다: 레슨마다 목록·단계·표·강조·장단점·따라 하기 중 두 종류 이상, 비교는 표', () => {
  for (const l of CH8) {
    const kinds = new Set(
      l.sections.flatMap((s) => s.paragraphs.filter((b) => typeof b === 'object' && NON_PARAGRAPH.includes(b.type)).map((b) => b.type)),
    );
    assert.ok(kinds.size >= 2, `${l.id}: 문단 외 요소 종류 ${[...kinds].join(',')}`);
    assert.ok(blocksOf(l, 'table').length >= 1, `${l.id}: 비교 표`);
  }
  // 파일 하나로 되는 일과 서버가 필요한 일(8-1)
  const sizes = blocksOf(lessonOf('8-1'), 'table')[0];
  assert.ok(sizes.rows.some((r) => r[1] === '돼요') && sizes.rows.some((r) => r[1] === '안 돼요'), '8-1: 되는 일·안 되는 일');
});

test('8-2: 받은 코드를 VS Code 새 폴더(first-page)의 index.html로 저장해 브라우저로 연다(5-3·5-6을 가리킴)', () => {
  const l = lessonOf('8-2');
  assert.equal(l.title, '첫 웹페이지 만들어 내 컴퓨터에서 열기');
  assert.equal(blocksOf(l, 'steps').length, 0, '저장 순서는 번호 단계가 아니라 따라 하기');
  const walks = blocksOf(l, 'walkthrough');
  assert.equal(walks.length, 1, '따라 하기 하나');
  const save = walks[0].steps.map((s) => s.do).join(' ');
  assert.ok(walks[0].steps.length >= 3);
  for (const re of [/first-page/, /index\.html/, /Open Folder/, /5-3/, /5-6/, /브라우저/]) assert.match(save, re);
  assert.doesNotMatch(bodyText(l), /메모장에 붙여|모든 파일/, '메모장 저장이 아니라 VS Code 저장');
  // 저장 안 함(탭의 점)은 따라 하기 단계의 성공 모습·막히면에서, 주소 칸 file:은 끝 단계 성공 모습에서
  assert.ok(walks[0].steps.some((s) => /점이 사라져요/.test(s.see ?? '') && /저장 전/.test(s.ifStuck ?? '')), '저장 확인');
  assert.match(walks[0].steps.at(-1).see, /file:/);
  // 막히면 보이는 그대로 다시 묻기
  assert.deepEqual(blocksOf(l, 'table')[0].head, ['이렇게 물으면', '이렇게 바꿔요']);
  assert.ok(l.mistakes.some((m) => /다시 물어요/.test(m.title)));
  // 실습은 로컬: VS Code 폴더에 저장하고 브라우저로 열기, 지어낸 모임
  assert.match(l.practice.steps.join(' '), /first-page/);
  assert.match(l.practice.prompt, /가짜 도서관/);
  assert.match(l.practice.check, /file:/);
});

test('8-3: 저장소 만들기 → push(5-9) → Codespaces에서 열기, 로컬과 비교 표, 노트북을 꺼도 된다', () => {
  const l = lessonOf('8-3');
  assert.equal(l.title, 'GitHub에 올리고 GitHub에서 열어 보기');
  assert.equal(blocksOf(l, 'steps').length, 0);
  const [up, open] = blocksOf(l, 'walkthrough');
  assert.equal(blocksOf(l, 'walkthrough').length, 2, '올리기·열기 따라 하기 둘');
  const walkText = (w) => w.steps.flatMap((s) => [s.do, s.see ?? '', s.ifStuck ?? '']).join(' ');
  const upText = walkText(up);
  for (const re of [/저장소 초기화/, /커밋/, /Publish Branch/, /비공개/, /5-9/, /Private/]) assert.match(upText, re);
  // 버튼 이름이 버전마다 다른 단계는 지어내지 않고 확인 필요 + 공식 안내
  assert.match(upText, /TODO\(확인 필요\).*공식 안내/);
  const openText = walkText(open);
  for (const re of [/Codespaces/, /python3 -m http\.server 8000/, /포트/, /Ctrl\+C/, /지워요/, /Ports/]) assert.match(openText, re);
  // 로컬과 GitHub 비교 표, 컴퓨터를 꺼도 된다는 강조
  const cmp = blocksOf(l, 'table').find((t) => t.head.includes('내 컴퓨터(로컬)'));
  assert.ok(cmp, '로컬·GitHub 비교 표');
  assert.ok(cmp.rows.some((r) => r[0] === '노트북을 끄면'));
  assert.ok(blocksOf(l, 'callout').some((c) => c.tone === 'remember' && /노트북을 꺼도/.test(c.text)));
  // 배포는 여기서 하지 않고 8-4의 선택으로
  assert.doesNotMatch(bodyText(l), /호스팅/);
  assert.match(bodyText(l), /8-4/);
  // 실습은 로컬과 GitHub 둘 다
  const p = l.practice.steps.join(' ');
  assert.match(p, /Publish Branch/);
  assert.match(p, /Codespace/);
  assert.match(p, /내 컴퓨터 브라우저/);
});

test("8-4: 고치고 커밋·push → GitHub 확인, 되돌리기(5-7), 마지막 소제목 '(선택) 웹 주소로 공개하기'(5-12)", () => {
  const l = lessonOf('8-4');
  assert.equal(l.title, '고치고 다시 올리기, (선택) 남에게 보여 주기');
  assert.equal(blocksOf(l, 'steps').length, 0);
  const walks = blocksOf(l, 'walkthrough');
  assert.equal(walks.length, 1);
  const text = walks[0].steps.flatMap((s) => [s.do, s.see ?? '']).join(' ');
  for (const re of [/변경 내역/, /커밋/, /Sync Changes/, /push/, /github\.com/]) assert.match(text, re);
  // 되돌리기: 커밋 전·후 표
  const back = blocksOf(l, 'table').find((t) => t.head[1] === '되돌리는 법');
  assert.ok(back && back.rows.length === 2, '되돌리기 표');
  assert.match(l.sections[1].paragraphs[0], /5-7/);
  // 초보가 보는 마지막 소제목이 선택 공개, 필수가 아니라는 강조
  const seen = v3Sections(l, 'beginner');
  const last = seen[seen.length - 1].section;
  assert.equal(last.title, '(선택) 웹 주소로 공개하기');
  const lastText = JSON.stringify(last);
  assert.match(lastText, /5-12/);
  assert.match(lastText, /필수가 아니에요/);
  assert.match(lastText, /결제 정보.*멈춰요/);
  assert.ok(l.mistakes.some((m) => /공개해야 끝난다/.test(m.title)));
  // 캐시는 보통·숙련자 '조금 더'에서
  assert.ok(l.sections.find((s) => s.levels)?.title.includes('안 바뀔 때'));
});

test('도식은 흐름이 있는 8-3(push → Codespace flow)·8-4(고치고 다시 올리기 cycle)에만, 모든 수준에 보인다', () => {
  const up = lessonOf('8-3').sections.find((s) => s.diagram);
  assert.equal(up.diagram.kind, 'flow');
  assert.equal(up.levels, undefined);
  assert.deepEqual(
    up.diagram.nodes.map((n) => n.label),
    ['내 컴퓨터 폴더', 'GitHub 저장소', 'Codespace', '내 브라우저 탭'],
  );
  const fix = lessonOf('8-4').sections.find((s) => s.diagram);
  assert.equal(fix.diagram.kind, 'cycle');
  assert.equal(fix.levels, undefined);
  for (const id of ['8-1', '8-2']) assert.equal(lessonOf(id).sections.filter((s) => s.diagram).length, 0, id);
});

test('실습: 네 레슨 모두 무료로 끝까지(2~3단계, minPlan free, AI별 차이 블록 없음)', () => {
  for (const l of CH8) {
    const p = l.practice;
    assert.ok(p, `${l.id}: 실습 있음`);
    assert.ok(p.steps.length >= 2 && p.steps.length <= 3, l.id);
    assert.ok(p.prompt.trim() && p.check.trim(), l.id);
    assert.equal(p.minPlan, 'free', l.id);
    assert.equal(p.byAi, undefined, `${l.id}: 일반 대화만 써서 AI별 차이가 없어요`);
  }
});

test('8장 수준별 차이: 소제목 수준마다 2~4개, 왕초보만 용어 풀이, 보통·숙련자만 조금 더 소제목 하나', () => {
  for (const l of CH8) {
    const n = Object.fromEntries(LEVELS.map((lv) => [lv, v3Sections(l, lv).length]));
    for (const lv of LEVELS) assert.ok(n[lv] >= 2 && n[lv] <= 4, `${l.id} ${lv}: 소제목 ${n[lv]}개`);
    assert.equal(n.beginner0, n.beginner, l.id);
    assert.equal(n.intermediate, n.beginner + 1, l.id);
    assert.equal(n.advanced, n.intermediate, l.id);
    const more = l.sections.filter((s) => s.levels);
    assert.equal(more.length, 1, `${l.id}: 조금 더 소제목 하나`);
    assert.deepEqual(more[0].levels, ['intermediate', 'advanced'], l.id);
    assert.match(more[0].title, /^조금 더: /, l.id);
    for (const lv of LEVELS) {
      const html = renderToStaticMarkup(h(LessonV3View, { lesson: l, level: lv }));
      assert.equal(html.includes('v3-terms'), lv === 'beginner0', `${l.id} ${lv}: 용어 풀이는 왕초보만`);
    }
  }
});

test('8장 용어: 왕초보 용어 풀이의 낱말은 용어사전에 있고 레슨 terms에도 있다, 포트는 8모듈 새 용어', () => {
  const byWord = new Map(GLOSSARY.map((t) => [t.word, t]));
  for (const l of CH8) {
    assert.ok(l.sections.some((s) => s.terms?.length), `${l.id}: 왕초보 용어 풀이 있음`);
    for (const s of l.sections)
      for (const t of s.terms ?? []) {
        const g = byWord.get(t.word);
        assert.ok(g, `${l.id}: 용어사전에 '${t.word}' 없음`);
        assert.ok(l.terms.includes(g.id), `${l.id}: terms에 '${g.id}' 없음`);
      }
  }
  for (const id of ['static-page', 'css', 'url', 'version', 'cache', 'error-message', 'port'])
    assert.equal(GLOSSARY.find((t) => t.id === id)?.module, 8, id);
  // HTML·자바스크립트·Codespaces·push·배포는 5장에서 처음 풀어요.
  for (const id of ['html', 'javascript', 'codespaces', 'push', 'deploy']) assert.equal(GLOSSARY.find((t) => t.id === id)?.module, 5, id);
  assert.ok(lessonOf('8-3').terms.includes('port'));
  assert.ok(lessonOf('8-3').terms.includes('codespaces'));
});

test('8장 체크: 판단이 필요한 1~2문제(상황 판단 포함), 보기 3개, 해설에 오답 이유까지', () => {
  for (const l of CH8) {
    assert.ok(l.quiz.length >= 1 && l.quiz.length <= 2, `${l.id}: 체크 ${l.quiz.length}문제`);
    assert.ok(l.quiz.some((q) => q.kind === 'situation'), l.id);
    for (const q of l.quiz) {
      assert.equal(q.choices.length, 3, `${l.id} ${q.q}`);
      assert.ok(q.why.length >= 80, `${l.id} ${q.q}: 해설에 오답 이유까지`);
      assert.match(q.why, /그럴듯하지만/, `${l.id} ${q.q}: 그럴듯한 오답이 왜 틀렸는지`);
    }
  }
});

test('8장 updates: 진도 유지. 형식 3 개편 major는 그대로, 8-2~8-4는 2026-12-06 major + summary, 8-1은 minor', () => {
  for (const l of CH8) {
    const v3 = (l.updates ?? []).filter((u) => u.level === 'major' && u.note.includes('형식 3 개편(진도 유지)'));
    assert.equal(v3.length, 1, l.id);
    assert.equal(v3[0].date, '2026-12-05', l.id);
  }
  for (const id of ['8-2', '8-3', '8-4']) {
    const l = lessonOf(id);
    const major = l.updates.filter((u) => u.level === 'major' && u.date === '2026-12-06');
    assert.equal(major.length, 1, id);
    assert.match(major[0].note, /8장 개편\(진도 유지\)/, id);
    assert.ok(major[0].summary.some((s) => s.includes(l.title)), `${id}: summary에 새 제목`);
    assert.ok(major[0].summary.some((s) => s.includes('끝낸 진도는 그대로예요')), id);
  }
  const minor = lessonOf('8-1').updates.filter((u) => u.date === '2026-12-06');
  assert.deepEqual(minor.map((u) => u.level), ['minor', 'minor']);
  // 장단점·따라 하기로 다시 정리한 건 제목·흐름이 그대로라 minor(진도 알림 없음)
  for (const l of CH8) {
    const last = updatesBeforeDetail(l).at(-1);
    assert.equal(last.level, 'minor', l.id);
    assert.equal(last.date, '2026-12-06', l.id);
    assert.match(last.note, /좋은 점·조심할 점/, l.id);
    assert.match(last.note, /따라 하기/, l.id);
  }
});

test('8장 장단점: 레슨마다 proscons 하나, 드는 것(cost)에 요금·대기 시간·보안, 숫자를 지어내지 않는다', () => {
  for (const l of CH8) {
    const pcs = blocksOf(l, 'proscons');
    assert.equal(pcs.length, 1, `${l.id}: 장단점 하나`);
    const seen = v3Sections(l, 'beginner').flatMap(({ section }) => section.paragraphs);
    assert.ok(seen.includes(pcs[0]), `${l.id}: 초보에게도 보이는 소제목에`);
    const labels = pcs[0].cost.map((c) => c.label);
    for (const need of ['요금', '대기 시간', '보안']) assert.ok(labels.includes(need), `${l.id}: 드는 것 '${need}'`);
    for (const c of pcs[0].cost) {
      // 요금·한도 숫자는 지어내지 않아요: 0원(내 컴퓨터·무료 사용량 안) 말고는 숫자 없이, 모르면 공식 안내
      assert.doesNotMatch(c.value.replace(/0원/g, ''), /\d/, `${l.id} ${c.label}: 숫자 없음`);
      if (c.label === '요금' && !/^내 컴퓨터에서 열면 0원$/.test(c.value)) assert.match(c.value, /공식 안내/, `${l.id}: 요금은 공식 안내`);
    }
  }
  // 토큰은 AI와 코드를 주고받는 레슨(8-1 계획, 8-2 코드 받기)에서 적어요
  for (const id of ['8-1', '8-2']) assert.ok(blocksOf(lessonOf(id), 'proscons')[0].cost.some((c) => c.label === '토큰'), id);
  // 보안: 8-3은 로그인 권한, 8-4는 공개 주소
  assert.ok(blocksOf(lessonOf('8-3'), 'proscons')[0].cons.some((c) => /권한/.test(c.title + c.body)));
  assert.ok(blocksOf(lessonOf('8-4'), 'proscons')[0].cons.some((c) => /누구나/.test(c.title)));
  // 화면: 장단점 칸이 그려져요
  for (const l of CH8) assert.ok(renderToStaticMarkup(h(LessonV3View, { lesson: l, level: 'beginner' })).includes('v3-pc'), l.id);
});

test('8장 따라 하기: 실습 있는 레슨은 walkthrough(본문이나 실습), 단계마다 성공 모습, 막히는 단계에 막히면', () => {
  for (const l of CH8) {
    const walks = [...blocksOf(l, 'walkthrough'), ...(l.practice?.walkthrough ? [l.practice.walkthrough] : [])];
    if (l.practice) assert.ok(walks.length >= 1, `${l.id}: 실습 있는 레슨은 따라 하기`);
    for (const w of walks) {
      assert.ok(w.goal && w.done && w.need.length >= 1, l.id);
      assert.ok(w.steps.every((s) => s.see), `${l.id}: 단계마다 '이렇게 보이면 성공'`);
      assert.ok(w.steps.some((s) => s.ifStuck), `${l.id}: '막히면'이 있는 단계`);
      // 두루뭉술한 안내 금지
      assert.doesNotMatch(JSON.stringify(w), /설정해 보세요|적당히|알아서/, l.id);
    }
  }
  // 8-1은 실습 칸 안(practice.walkthrough), 8-2~8-4는 본문 소제목 안
  assert.ok(lessonOf('8-1').practice.walkthrough);
  const wt = renderToStaticMarkup(walkthroughView(lessonOf('8-1').practice.walkthrough));
  assert.ok(wt.includes('v3-wt'));
  for (const id of ['8-2', '8-3', '8-4'])
    assert.ok(renderToStaticMarkup(h(LessonV3View, { lesson: lessonOf(id), level: 'beginner' })).includes('v3-wt'), id);
});

test('8장은 본문 v3 문단 규칙(소제목 문단·강조·덧붙임 120자 이하, 2문장까지)을 지킨다', () => {
  for (const l of CH8) assert.deepEqual(v3BodyWarnings(l), [], l.id);
});

test('8장은 해요체이고, AI 서비스·모델 이름과 실데이터를 쓰지 않는다', () => {
  for (const l of CH8) {
    const text = bodyText(l);
    assert.doesNotMatch(text, /(합니다|습니다|입니다|됩니다)[.?]/, `${l.id}: 해요체`);
    assert.doesNotMatch(text, /ChatGPT|Claude|Gemini|GPT-\d|Opus|Sonnet|Haiku|Flash|Pro\b|Plus\b/, `${l.id}: AI·모델·요금제 이름`);
    assert.doesNotMatch(text, /\d{2,3}-\d{3,4}-\d{4}|@[a-z0-9-]+\.[a-z]|https?:\/\//i, `${l.id}: 연락처·실제 주소`);
  }
});

// 도식 칸을 누르면 보이는 설명(detail): 레슨 본문을 읽고 칸마다 한 단계 자세한 장면을 적었어요.
test('8-3·8-4: 이 레슨 도식은 detail 칸이 2개 이상이고 강조 칸에 detail이 있다(updates에 minor 한 줄)', () => {
  for (const id of ['8-3', '8-4']) assertDiagramDetail(lessonOf(id));
});
