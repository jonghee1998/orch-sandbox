// 5장(5-1~5-12)을 '코드를 처음 보는 사람' 기준 12개 레슨으로 다시 짠 결과 검사(2026-12-06, run #181 Step 2·3).
// - 열두 레슨 모두 형식 3 스키마·분량·금지 표현·구조(연속 문단·비문단 요소) 검사를 통과해요.
// - 순서: 5-1 코드 → 5-2 실행 → 5-3 VS Code → 5-4 터미널 → 5-5 실행 방법 비교 → 5-6 VS Code에서 종류별 실행
//   → 5-7 Git → 5-8 GitHub(왜·화면·낱말) → 5-9 GitHub에 올리고 GitHub에서 실행 → 5-10 API → 5-11 DB → 5-12 배포(선택).
// - 앞 레슨에서 설명하지 않은 개념을 쓰지 않아요: 5-1~5-4에는 Git·GitHub·API가 없고, 5-7(Git)에는 GitHub가 없어요.
// - screen 안내 도식: 5-2 브라우저(file:/// 주소), 5-3 VS Code 화면, 5-4 VS Code 터미널 칸, 5-7 VS Code 소스 제어 화면, 5-8 GitHub 저장소 화면.
// - 5-9는 로컬 실행과 Codespaces 실행 비교 표, '내 컴퓨터를 꺼도' 강조, 두 곳에서 같은 파일을 실행하는 실습을 둬요.
// - 진도는 되돌리지 않아요: 5-1~5-6은 id 그대로 updates에 2026-12-06 major, 새 5-7~5-12는 added 하나.
// 2026-12-06 5-1~5-6 다듬기('개발 첫걸음 = 쉽고 자세히', run #225 Step 1):
// - 실제 코드 몇 줄(목록 머리말), 실제 파일 이름, 화면 구조 screen 도식(5-2 브라우저·5-4 터미널 칸 추가)을 붙여요.
// - 실습은 practice.walkthrough(준비물 → 단계(성공 모습·막히면) → 끝난 모습), 체크는 개념 확인 1~2문제,
//   5-5는 설치 없이·내 컴퓨터에서 돌리기 장단점(proscons). 본문 문단은 본문 v3 규칙(120자·2문장)도 지켜요.
// 2026-12-06 5-7~5-12 다듬기 + 새 5-13 '시크릿 키와 환경변수'(run #225 Step 2):
// - 5-7~5-10은 따라 하기(첫 커밋·변경 취소 / 가입·비공개 저장소 / 두 곳 실행 / 공개 API 요청)를 두고, 5-11·5-12는 개념·선택 레슨이라 실습이 없어요.
// - 5-7~5-12는 updates에 added 뒤 2026-12-06 major(5장 다듬기, 진도 유지), 체크는 1~2문제.
// - 5-13은 secret 블록(넣는 곳·넣으면 안 되는 곳), 새었을 때 할 일 steps, .env → .gitignore → process.env → git status 따라 하기(가짜 값만).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LessonV3View } from '../app/learn/[lesson]/LessonV3View.ts';
import { LEVELS, isLessonV3, validateLesson } from '../lib/curriculum.ts';
import { glossaryIds } from '../lib/glossary.ts';
import { lessonStyleProblems, v3BodyWarnings, v3StructureProblems } from '../lib/lesson-style.ts';
import { sortLessonIds } from '../lib/lesson-page.ts';
import { v3Sections } from '../lib/lesson-view.ts';
import { UI_TEXT } from '../lib/ui-text.ts';
import { loadIconNames } from './helpers/icons.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const lessonOf = (id) => JSON.parse(read(`content/lessons/5/${id}.json`));
const IDS = Array.from({ length: 13 }, (_, i) => `5-${i + 1}`);
const OLD_IDS = IDS.slice(0, 6);
/** 5장 개편 때 새로 생기고(added) 이번에 다듬은(major) 레슨 */
const MID_IDS = IDS.slice(6, 12);
const CH5 = IDS.map(lessonOf);
const GLOSSARY = JSON.parse(read('content/glossary.json'));
const GLOSSARY_IDS = glossaryIds(GLOSSARY);
const ICONS = loadIconNames();
const T3 = UI_TEXT.lessonV3;
const NON_PARAGRAPH = ['list', 'steps', 'table', 'callout', 'pair', 'flow', 'proscons', 'walkthrough', 'checklist', 'secret'];
/** 손으로 해 보는 실습(따라 하기)이 있는 레슨 */
const PRACTICE_IDS = ['5-2', '5-3', '5-4', '5-5', '5-6', '5-7', '5-8', '5-9', '5-10', '5-13'];
/** 개념·선택 레슨이라 실습이 없는 레슨 */
const CONCEPT_IDS = ['5-1', '5-11', '5-12'];
const blocksOf = (l, type) => l.sections.flatMap((s) => s.paragraphs.filter((b) => typeof b === 'object' && b.type === type));
const screenOf = (l) => l.sections.find((s) => s.diagram?.kind === 'screen');
/** 학습자에게 보이는 레슨 글(변경 기록 updates는 예전 제목을 그대로 남겨서 빼요) */
const bodyText = (l) => JSON.stringify({ ...l, updates: undefined });

test('5장 열세 레슨은 형식 3이고 스키마·분량·금지 표현·구조 검사를 통과한다(id·순서 그대로)', () => {
  assert.deepEqual(
    readdirSync(new URL('../content/lessons/5/', import.meta.url))
      .filter((f) => f.endsWith('.json'))
      .map((f) => f.replace(/\.json$/, ''))
      .sort((a, b) => Number(a.split('-')[1]) - Number(b.split('-')[1])),
    IDS,
    '5장 파일은 5-1~5-13 열세 개',
  );
  assert.deepEqual(
    CH5.map((l) => [l.id, l.module]),
    IDS.map((id) => [id, 5]),
  );
  for (const l of CH5) {
    assert.equal(l.format, 3, l.id);
    assert.ok(isLessonV3(l), l.id);
    assert.deepEqual(validateLesson(l, GLOSSARY_IDS, ICONS), [], l.id);
    assert.deepEqual(lessonStyleProblems(l), [], l.id);
    assert.deepEqual(v3StructureProblems(l), [], l.id);
    for (const key of ['summary', 'byLevel', 'diagram']) assert.equal(l[key], undefined, `${l.id}: ${key} 없음`);
  }
});

test('레슨 총수는 파일에서 계산한다: 모듈별 파일 수의 합(5장은 13개)', () => {
  const dir = new URL('../content/lessons/', import.meta.url);
  const perModule = readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => readdirSync(new URL(`${d.name}/`, dir)).filter((f) => f.endsWith('.json')).length);
  const total = perModule.reduce((a, b) => a + b, 0);
  assert.equal(CH5.length, 13);
  assert.ok(total >= 56, `전체 레슨 ${total}개(5장 개편 전 49개 + 새 5-7~5-13 7개 이상)`);
  // 개수를 글자로 박아 두지 않아요: 화면·문서 문구는 이 계산을 써요.
  for (const p of ['app/page.tsx', 'lib/me-account.ts', 'lib/ui-text.ts', 'content/curriculum.json'])
    assert.doesNotMatch(read(p), /레슨 (49|55|56)개/, `${p}: 레슨 수를 박아 둔 문구`);
});

test('두 자리 번호(5-10~5-13)도 숫자 순서로 놓인다: 5-9 다음, 6-1 앞', () => {
  const shuffled = ['6-1', '5-13', '5-10', '5-2', '5-12', '5-9', '5-1', '5-11'];
  assert.deepEqual(sortLessonIds(shuffled), ['5-1', '5-2', '5-9', '5-10', '5-11', '5-12', '5-13', '6-1']);
});

test('5장 제목은 코드를 처음 보는 사람의 순서다', () => {
  assert.deepEqual(
    CH5.map((l) => l.title),
    [
      '코드란 무엇인가요',
      '코드가 실행된다는 것',
      '코드 편집기: VS Code',
      '터미널: 글자로 컴퓨터에게 일 시키기',
      'AI가 만들어 준 코드를 실행하는 방법들',
      'VS Code에서 실행하기: 종류별로',
      'Git: 저장 지점 남기기',
      'GitHub: 왜 올리고, 어떻게 생겼나',
      'GitHub에 올리고, GitHub에서 실행하기',
      'API와 API 키',
      '데이터베이스: 기록이 남는 곳',
      '배포: 남에게 보여 주고 싶을 때(선택)',
      '시크릿 키와 환경변수',
    ],
  );
});

test('장 요약(curriculum.json·PROJECT_PLAN 표)은 새 13개 순서를 따른다', () => {
  const m5 = JSON.parse(read('content/curriculum.json')).find((m) => m.id === 5);
  const order = ['코드', '실행', 'VS Code', '터미널', '실행 방법', 'Git', 'GitHub', 'Codespaces', 'API', 'DB', '배포(선택)', '시크릿 키'];
  let at = -1;
  for (const w of order) {
    const i = m5.summary.indexOf(w, at + 1);
    assert.ok(i > at, `요약에 '${w}'가 순서대로: ${m5.summary}`);
    at = i;
  }
  assert.ok(read('docs/PROJECT_PLAN.md').includes(`| 5 | ${m5.title} | ${m5.summary} |`));
});

test('5-1~5-4에는 Git·GitHub·API가 없다(앞에서 설명하지 않은 개념), 5-5는 비교 표에서 이름만 5-9로 가리킨다', () => {
  const banned = /Git|깃|\bAPI\b/;
  for (const id of ['5-1', '5-2', '5-3', '5-4']) {
    const l = lessonOf(id);
    assert.doesNotMatch(bodyText(l), banned, `${id}: 본문`);
    for (const t of ['git', 'github', 'repository', 'commit', 'api', 'api-key']) assert.ok(!l.terms.includes(t), `${id}: terms ${t}`);
  }
  const l = lessonOf('5-5');
  const [table] = blocksOf(l, 'table');
  const githubRows = table.rows.filter((r) => r.join(' ').includes('GitHub'));
  assert.equal(githubRows.length, 1, '표의 한 줄에서만');
  assert.match(githubRows[0][0], /5-9/, 'GitHub 줄은 5-9를 가리켜요');
  const withoutTable = { ...l, updates: undefined, sections: l.sections.map((s) => ({ ...s, paragraphs: s.paragraphs.filter((b) => b.type !== 'table') })) };
  assert.doesNotMatch(JSON.stringify(withoutTable), banned, '5-5 표 밖에는 Git·API 설명이 없어요');
});

test('5장은 줄글만 잇지 않는다: 레슨마다 목록·단계·표·강조 중 두 종류 이상', () => {
  for (const l of CH5) {
    const kinds = new Set(
      l.sections.flatMap((s) => s.paragraphs.filter((b) => typeof b === 'object' && NON_PARAGRAPH.includes(b.type)).map((b) => b.type)),
    );
    assert.ok(kinds.size >= 2, `${l.id}: 문단 외 요소 종류 ${[...kinds].join(',')}`);
  }
});

test('도식은 screen 안내 도식뿐: 5-2 브라우저, 5-3 VS Code, 5-4 터미널 칸, 5-7 소스 제어, 5-8 GitHub 저장소(모든 수준, 단순화한 그림이라고 밝힘)', () => {
  const withDiagram = CH5.filter((l) => l.sections.some((s) => s.diagram)).map((l) => l.id);
  assert.deepEqual(withDiagram, ['5-2', '5-3', '5-4', '5-7', '5-8']);
  for (const id of withDiagram) {
    const l = lessonOf(id);
    assert.equal(l.sections.filter((s) => s.diagram).length, 1, id);
    const s = screenOf(l);
    assert.ok(s, `${id}: screen`);
    assert.equal(s.levels, undefined, `${id}: 도식은 모든 수준에 보여요`);
    assert.ok(s.paragraphs.some((b) => b.type === 'diagram'), `${id}: 도식 자리 블록`);
    assert.match(s.diagram.caption, /실제 화면이 아니라/, `${id}: 캡션`);
    assert.ok(
      s.paragraphs.some((b) => typeof b === 'string' && /실제 화면이 아니라/.test(b)),
      `${id}: 단순화한 그림이라고 밝혀요`,
    );
  }
});

test('5-1: 실제 파이썬 코드 세 줄, 언어 표(파일 이름 끝 칸), .txt와 .html 비교, 코드 한 줄 나눠 읽기', () => {
  const l = lessonOf('5-1');
  const [table] = blocksOf(l, 'table');
  assert.equal(table.head.at(-1), '파일 이름 끝');
  assert.deepEqual(table.rows.map((r) => r.at(-1)), ['.html', '.js', '.py']);
  const lists = blocksOf(l, 'list');
  const code = lists.find((b) => b.items.some((it) => it.head === 'print(price / people)'));
  assert.ok(code, '실제 코드 세 줄');
  assert.deepEqual(code.items.map((it) => it.head), ['price = 9000', 'people = 3', 'print(price / people)']);
  assert.match(code.items[2].text, /3000\.0/, '실행 결과까지');
  const print = lists.find((b) => b.items.some((it) => it.head === 'print'));
  assert.deepEqual(print.items.map((it) => it.head), ['print', '( )', '" "']);
  const [pair] = blocksOf(l, 'pair');
  assert.deepEqual([pair.left.title, pair.right.title], ['할일.txt', '할일.html']);
  assert.match(bodyText(l), /SyntaxError/);
  assert.ok(l.terms.includes('file-extension') && l.terms.includes('syntax'));
});

test('5-2: 누가 코드를 읽나 표, HTML 네 줄 읽기, 브라우저 screen 도식(file:/// 주소), 메모장→브라우저 따라 하기', () => {
  const l = lessonOf('5-2');
  const [table] = blocksOf(l, 'table');
  assert.deepEqual(table.rows.map((r) => r[0]), ['브라우저', '파이썬 프로그램', '서버']);
  const [html] = blocksOf(l, 'list');
  assert.deepEqual(html.items.map((it) => it.head), ['<h1>오늘 할 일</h1>', '<ul>', '<li>우유 사기</li>', '</ul>']);
  const d = screenOf(l).diagram;
  assert.match(d.title, /브라우저/);
  assert.deepEqual(d.areas.map((a) => a.label), ['탭', '주소 칸', '그려진 페이지']);
  assert.match(d.areas[1].note, /file:\/\/\//);
  const p = l.practice;
  assert.match(p.steps.join(' '), /메모장/);
  assert.match(p.steps.join(' '), /\.html/);
  assert.match(p.steps.join(' '), /브라우저/);
  assert.match(p.prompt, /HTML/);
  const w = JSON.stringify(p.walkthrough);
  for (const want of [/코드연습/, /모든 파일/, /연습\.html\.txt/, /일반 텍스트/, /file:\/\/\//, /새로고침/]) assert.match(w, want);
});

test('5-3: VS Code 화면 구조를 screen 안내 도식으로(파일 목록·편집 칸·터미널 칸·확장), 설치부터 저장·브라우저까지 따라 하기', () => {
  const l = lessonOf('5-3');
  const s = l.sections.find((x) => x.diagram);
  assert.ok(s, '도식 있는 소제목');
  assert.equal(s.levels, undefined, '도식은 모든 수준에 보여요');
  assert.equal(s.diagram.kind, 'screen');
  assert.ok(s.paragraphs.some((b) => b.type === 'diagram'), '도식 자리 블록');
  assert.match(s.diagram.title, /VS Code/);
  const labels = s.diagram.areas.map((a) => a.label);
  for (const want of ['파일 목록', '편집 칸', '터미널 칸']) assert.ok(labels.includes(want), want);
  assert.ok(labels.some((x) => x.includes('확장')), '확장 자리');
  const [flow] = blocksOf(l, 'flow');
  assert.deepEqual(flow.steps, ['설치', '폴더 열기', '새 파일', '저장']);
  assert.match(bodyText(l), /무료/);
  assert.match(bodyText(l), /Windows/);
  assert.match(bodyText(l), /Mac/);
  const w = l.practice.walkthrough.steps.map((x) => x.do + (x.see ?? '') + (x.ifStuck ?? '')).join(' ');
  for (const want of [/code\.visualstudio\.com/, /Open Folder\(폴더 열기\)/, /I trust the authors/, /소개\.html/, /Ctrl\+S/, /동그라미/, /Reveal in Finder/])
    assert.match(w, want);
});

test('5-4: 터미널을 VS Code 안에서 여는 단계, 터미널 칸 screen 도식, 위치 명령 표(mkdir 포함), 멈춰야 하는 명령, 폴더 오가기 따라 하기', () => {
  const l = lessonOf('5-4');
  const [steps] = blocksOf(l, 'steps');
  assert.match(steps.items.join(' '), /New Terminal|새 터미널/);
  const d = screenOf(l).diagram;
  assert.match(d.title, /터미널/);
  for (const want of ['탭 줄', '위치 줄', '결과']) assert.ok(d.areas.some((a) => a.label === want), want);
  const [table] = blocksOf(l, 'table');
  assert.deepEqual(table.rows.map((r) => r[0]), ['pwd', 'ls', 'cd 폴더이름', 'mkdir 폴더이름']);
  const [danger] = blocksOf(l, 'list');
  assert.deepEqual(danger.items.map((it) => it.head), ['rm, del', 'sudo', 'curl … | sh', '> 파일이름']);
  assert.match(l.practice.steps.join(' '), /pwd/);
  assert.match(l.practice.steps.join(' '), /내 이름/, '경로에 보이는 내 이름을 가리라는 안내');
  const w = l.practice.walkthrough.steps.map((x) => x.do).join(' ');
  for (const want of [/pwd/, /ls/, /mkdir 자료/, /cd 자료/, /cd \.\./]) assert.match(w, want);
});

test('5-5: 실행 방법 여섯 가지 비교 표, 설치 없이·내 컴퓨터에서 돌리기 장단점(숫자를 지어내지 않음), 처음 추천 순서', () => {
  const l = lessonOf('5-5');
  const [table] = blocksOf(l, 'table');
  assert.deepEqual(table.head, ['방법', '설치', '내 컴퓨터 켜 두기', '내 파일 쓰기', '남에게 보여 주기']);
  assert.equal(table.rows.length, 6);
  assert.deepEqual(table.rows.map((r) => r[0].slice(0, 3)), ['(a)', '(b)', '(c)', '(d)', '(e)', '(f)']);
  assert.match(table.rows[2][0], /Google Colab/, '(c) 온라인 실행 환경 예');
  assert.match(table.rows[3][0], /5-6/);
  assert.match(table.rows[5][0], /7장/);
  assert.match(table.rows[4][2], /꺼도/, 'GitHub 쪽에서 돌리면 내 컴퓨터를 꺼도 돼요');
  // 장단점: 설치 없이(소제목 2) · 내 컴퓨터에서(소제목 3), 아래 한 줄 표에 설치·비용, 요금·한도 숫자는 쓰지 않아요
  const pcs = blocksOf(l, 'proscons');
  assert.equal(pcs.length, 2);
  assert.match(l.sections[1].title, /설치 없는 실행/);
  assert.match(l.sections[2].title, /로컬 실행/);
  for (const [i, pc] of pcs.entries()) {
    assert.ok(pc.pros.length >= 2 && pc.cons.length >= 2, `${i}: 좋은 점·조심할 점 둘 이상`);
    const labels = pc.cost.map((c) => c.label);
    assert.ok(labels.includes('설치') && labels.includes('비용'), `${i}: ${labels}`);
    for (const c of pc.cost) assert.doesNotMatch(c.value, /\d|원|\$/, `${i}: 숫자·요금을 지어내지 않아요 — ${c.value}`);
  }
  assert.match(pcs[0].cost.find((c) => c.label === '비용').value, /공식 안내 확인/);
  const [steps] = blocksOf(l, 'steps');
  assert.equal(steps.items.length, 3, '처음엔 무엇부터: 추천 순서');
  // 배포·올리기는 필수가 아니라 선택
  assert.ok(blocksOf(l, 'callout').some((c) => /필수가 아니에요/.test(c.text)));
  // AI 화면 안에서 실행하는 기능 이름은 실습 AI별 블록에만, 확실하지 않은 부분은 TODO(확인 필요)
  const byAi = l.practice.byAi;
  assert.deepEqual(Object.keys(byAi).sort(), ['chatgpt', 'claude', 'gemini']);
  for (const [ai, b] of Object.entries(byAi)) assert.match(b.note, /TODO\(확인 필요\)/, ai);
  assert.equal(l.practice.minPlan, 'free');
  assert.ok(Object.values(byAi).every((b) => b.paidOnly === undefined), '미리보기가 없으면 파일로 여는 단계로 넘어가요');
  assert.match(JSON.stringify(l.practice.walkthrough), /나눠내기\.html/);
});

test('5-6: 종류별 소제목(HTML·파이썬·자바스크립트·명령 읽기), 종류마다 번호 단계(3개 이상), 실행할 코드 세 줄, 자주 나는 오류, 파이썬 평균 따라 하기', () => {
  const l = lessonOf('5-6');
  assert.deepEqual(
    l.sections.map((s) => s.title.slice(0, 1)),
    ['①', '②', '③', '④'],
  );
  const stepsBySection = l.sections.map((s) => s.paragraphs.filter((b) => b.type === 'steps').length);
  assert.ok(stepsBySection.filter((n) => n > 0).length >= 3, `종류별 steps ${stepsBySection}`);
  assert.ok(blocksOf(l, 'steps').length >= 3);
  const text = bodyText(l);
  assert.match(l.sections[1].paragraphs.find((b) => b.type === 'steps').items.join(' '), /python3/, 'Mac은 python3');
  assert.match(l.sections[2].paragraphs.find((b) => b.type === 'steps').items.join(' '), /node /);
  assert.match(text, /npm/);
  const lists = blocksOf(l, 'list');
  const code = lists.find((b) => b.items.some((it) => it.head.startsWith('scores =')));
  assert.deepEqual(code.items.map((it) => it.head), ['scores = [72, 85, 90, 64, 88]', 'average = sum(scores) / len(scores)', 'print("평균:", average)']);
  const read = lists.find((b) => b.items.some((it) => it.head === '어느 폴더에서'));
  assert.deepEqual(read.items.map((it) => it.head), ['어느 폴더에서', '무엇을 설치하나', '무엇을 실행하나']);
  const mistakes = l.mistakes.map((m) => m.title + m.body).join(' ');
  assert.match(mistakes, /찾을 수 없음/);
  assert.match(mistakes, /파일 없음|No such file/);
  assert.match(l.practice.prompt, /평균/);
  assert.match(l.practice.steps.join(' '), /python 평균\.py/);
  assert.match(l.practice.check, /79\.8/);
  const w = l.practice.walkthrough;
  assert.match(w.steps[0].do, /python --version/);
  assert.ok(w.steps.some((s) => /79\.8/.test(s.see ?? '')), '성공 모습: 평균: 79.8');
  assert.ok(w.steps.some((s) => /85\.8/.test(s.see ?? '')), '숫자를 고치면 결과도 바뀌어요');
});

test('5장 실습: 손으로 해 보는 레슨(5-2~5-10·5-13)은 따라 하기(준비물 → 단계(성공 모습·막히면) → 끝난 모습)를 쓴다', () => {
  for (const id of PRACTICE_IDS) {
    const w = lessonOf(id).practice?.walkthrough;
    assert.ok(w, `${id}: practice.walkthrough`);
    assert.ok(w.goal.trim() && w.done.trim(), id);
    assert.ok(w.need.length >= 2, `${id}: 준비물 2개 이상`);
    assert.ok(w.steps.length >= 4, `${id}: 단계 4개 이상(자세히)`);
    assert.ok(w.steps.filter((s) => s.see).length >= w.steps.length - 1, `${id}: 단계마다 성공 모습`);
    assert.ok(w.steps.some((s) => s.ifStuck), `${id}: 막히는 단계에 '막히면'`);
  }
  assert.equal(lessonOf('5-1').practice, undefined, '5-1은 개념 레슨이라 실습 없음');
});

test('5장 전체가 본문 v3 문단 규칙(120자·2문장)을 지키고, 자주 하는 실수는 2~3개', () => {
  for (const l of CH5) {
    assert.deepEqual(v3BodyWarnings(l), [], l.id);
    assert.ok(l.mistakes.length >= 2 && l.mistakes.length <= 3, `${l.id}: 자주 하는 실수 2~3`);
  }
});

test('5-1~5-6은 본문 v3 문단 규칙(120자·2문장)을 지키고, 체크는 개념 확인 1~2문제(상황 판단 포함)', () => {
  for (const id of OLD_IDS) {
    const l = lessonOf(id);
    assert.deepEqual(v3BodyWarnings(l), [], id);
    assert.ok(l.quiz.length >= 1 && l.quiz.length <= 2, `${id}: 체크 ${l.quiz.length}문제`);
    assert.ok(l.quiz.some((q) => q.kind === 'situation'), `${id}: 상황 판단`);
    assert.equal(new Set(l.quiz.map((q) => q.kind)).size, l.quiz.length, `${id}: 종류 겹치지 않음`);
    assert.ok(l.mistakes.length >= 2 && l.mistakes.length <= 3, `${id}: 자주 하는 실수 2~3`);
  }
});

test('5-7: Git만 다루고 GitHub 설명이 없다, 되돌리기가 AI 코딩에서 필요한 이유와 VS Code 소스 제어 screen 도식', () => {
  const l = lessonOf('5-7');
  assert.doesNotMatch(bodyText(l), /GitHub|깃허브|\bpush\b|\bpull\b|원격|온라인 보관/, '5-7 본문에는 GitHub·push 설명이 없어요(5-8에서)');
  for (const t of ['github', 'push', 'pull', 'pull-request', 'codespaces']) assert.ok(!l.terms.includes(t), `terms ${t}`);
  assert.ok(['git', 'commit', 'repository', 'rollback'].every((t) => l.terms.includes(t)));
  assert.match(l.why.join(' '), /AI 코딩 도구/);
  assert.match(l.why.join(' '), /돌아갈 수/);
  const [steps] = blocksOf(l, 'steps');
  assert.match(steps.items[0], /커밋/, '맡기기 전에 먼저 커밋');
  assert.match(steps.items.at(-1), /되돌려요/);
  const d = screenOf(l).diagram;
  assert.match(d.title, /VS Code/);
  const labels = d.areas.map((a) => a.label);
  for (const want of ['소스 제어', '바뀐 파일', '변경 내역', '메시지 칸', '커밋 버튼']) assert.ok(labels.includes(want), want);
  assert.match(l.practice.steps.join(' '), /커밋/);
  assert.match(l.practice.steps.join(' '), /변경 내역/);
  // 커밋 메시지: 못 찾는 메시지와 다시 찾기 쉬운 메시지를 두 칸으로
  const msg = blocksOf(l, 'pair').find((p) => p.left.items.includes('수정'));
  assert.ok(msg, '커밋 메시지 비교');
  // 따라 하기: 저장소 초기화 → 첫 커밋 → 숫자 고치기 → 변경 내역 → 변경 취소
  const w = l.practice.walkthrough.steps.map((x) => x.do + (x.see ?? '') + (x.ifStuck ?? '')).join(' ');
  for (const want of [/git-scm\.com/, /Initialize Repository/, /처음 상태/, /user\.name/, /별명/, /빨간색/, /Discard Changes/]) assert.match(w, want);
  assert.doesNotMatch(w, /@/, '메일 주소 예시를 쓰지 않아요');
});

test('5-8: 이 강의는 GitHub에 올려서 쓴다고 맨 앞에 밝히고, 왜 올리나 목록·Git과 GitHub 비교 표·저장소 화면 screen 도식·낱말 목록', () => {
  const l = lessonOf('5-8');
  assert.match(l.why[0], /^이 강의는 앞으로 만든 코드를 GitHub에 올려서 써요/);
  assert.match(l.sections[0].title, /GitHub를 쓰는 이유/);
  // 왜 올리나: 고장·다른 기기와 사람·AI 코딩 에이전트·내 컴퓨터를 꺼도
  const [why] = l.sections[0].paragraphs.filter((b) => b.type === 'list');
  const whyText = why.items.map((it) => it.head + it.text).join(' ');
  for (const want of [/고장/, /다른 기기|사람/, /AI/, /꺼도/]) assert.match(whyText, want);
  // Git(내 컴퓨터 기록)과 GitHub(온라인 보관소) 비교 표
  const [table] = blocksOf(l, 'table');
  assert.deepEqual(table.head, ['비교', 'Git', 'GitHub']);
  assert.match(table.rows.find((r) => r[0] === '어디에 있나').join(' '), /내 컴퓨터.*GitHub 서버/);
  // 저장소 화면 구성
  const d = screenOf(l).diagram;
  assert.match(d.title, /GitHub/);
  const labels = d.areas.map((a) => a.label);
  for (const want of ['저장소 이름', '파일 목록', 'README', '커밋 기록', '브랜치 선택']) assert.ok(labels.includes(want), want);
  const tabs = d.areas.find((a) => a.label === '탭 줄');
  for (const tab of ['Issues', 'Pull requests', 'Actions']) assert.ok(tabs.note.includes(tab), `탭 줄: ${tab}`);
  assert.doesNotMatch(JSON.stringify(d), /logo|로고|octocat|icon/i, '로고·아이콘 없이 글자만');
  // 낱말 목록: 각 한 줄 쉬운 설명
  const termList = blocksOf(l, 'list').find((b) => b.items.some((it) => it.head?.startsWith('저장소')));
  const heads = termList.items.map((it) => it.head);
  for (const want of ['저장소(repository)', '커밋(commit)', '브랜치(branch)', 'push·pull', 'README', '이슈(Issue)', 'PR(풀 리퀘스트)', 'Actions', '공개·비공개'])
    assert.ok(heads.includes(want), `낱말 목록: ${want}`);
  for (const it of termList.items) assert.ok(it.text.length <= 80, `${it.head}: 한두 문장`);
  const pr = termList.items.find((it) => it.head === 'PR(풀 리퀘스트)');
  assert.match(pr.text, /검토받으려고 올리는 바뀐 내용 묶음/);
  assert.match(pr.text, /7장/);
  for (const t of ['repository', 'commit', 'branch', 'push', 'pull', 'readme', 'issue', 'pull-request', 'github-actions', 'public-repository'])
    assert.ok(l.terms.includes(t), `terms ${t}`);
  // 계정 만들기·공개/비공개 고르기 실습(무료)
  const p = l.practice;
  assert.equal(p.minPlan, 'free');
  assert.match(p.steps.join(' '), /계정/);
  assert.match(p.steps.join(' '), /Private\(비공개\)/);
  assert.match(p.steps.join(' '), /README/);
  // 따라 하기: 가입(실명 대신 아이디) → 메일 인증 → New repository → Private + README → 여섯 자리 찾기
  const w = p.walkthrough.steps.map((x) => x.do + (x.see ?? '') + (x.ifStuck ?? '')).join(' ');
  for (const want of [/Sign up/, /인증 코드/, /New repository/, /code-practice/, /Private/, /README/, /커밋 1개/]) assert.match(w, want);
  assert.match(p.walkthrough.need.join(' '), /실명이 아닌/);
});

test('5-9: 올리는 두 방법(웹·VS Code push), Codespaces, 로컬 비교 표, "내 컴퓨터를 꺼도" 강조', () => {
  const l = lessonOf('5-9');
  const titles = l.sections.map((s) => s.title);
  assert.match(titles[0], /①.*웹 화면/);
  assert.match(titles[1], /②.*VS Code.*push/);
  const stepsOf = (i) => l.sections[i].paragraphs.find((b) => b.type === 'steps').items.join(' ');
  assert.match(stepsOf(0), /Upload files/);
  assert.match(stepsOf(0), /Commit changes/);
  assert.match(stepsOf(1), /커밋/);
  assert.match(stepsOf(1), /push/);
  const text = bodyText(l);
  assert.match(text, /Codespaces/);
  assert.match(text, /무료 사용량/);
  assert.match(text, /한도는 TODO\(확인 필요\)/, '정확한 한도는 지어내지 않아요');
  assert.match(text, /Actions/);
  // 핵심 강조: 로컬이 아니라 GitHub 컴퓨터, 내 컴퓨터를 꺼도 돼요
  const callout = blocksOf(l, 'callout').find((c) => /컴퓨터를 꺼도/.test(c.text));
  assert.ok(callout, "'컴퓨터를 꺼도' 강조");
  assert.match(callout.text, /로컬/);
  assert.match(callout.text, /GitHub의 컴퓨터/);
  // 로컬 실행과 비교 표
  const [table] = blocksOf(l, 'table');
  assert.equal(table.head.length, 3);
  assert.match(table.head[1], /로컬/);
  assert.match(table.head[2], /Codespaces/);
  assert.deepEqual(table.rows.map((r) => r[0]), ['어디서 도나', '컴퓨터 켜 두기', '비용', '내 파일 쓰기']);
  assert.match(table.rows[1][2], /꺼도/);
  assert.ok(['push', 'pull', 'codespaces', 'github-actions', 'local'].every((t) => l.terms.includes(t)));
});

test('5-9 실습: 같은 파이썬 파일을 ① 내 컴퓨터 VS Code와 ② Codespaces에서 실행하고 두 결과와 차이를 비교한다(무료)', () => {
  const p = lessonOf('5-9').practice;
  assert.equal(p.steps.length, 3);
  assert.match(p.steps[0], /^내 컴퓨터/);
  assert.match(p.steps[0], /VS Code/);
  assert.match(p.steps[0], /python 평균\.py/);
  assert.match(p.steps[1], /^GitHub/);
  assert.match(p.steps[1], /Codespaces/);
  assert.match(p.steps[1], /python 평균\.py/);
  assert.match(p.steps[2], /지워요/, '다 쓴 Codespace 정리');
  assert.match(p.prompt, /① 내 컴퓨터 VS Code/);
  assert.match(p.prompt, /② GitHub Codespaces/);
  assert.match(p.prompt, /꺼도/);
  assert.match(p.prompt, /가려요/, '경로에 보이는 내 이름을 가리라는 안내');
  assert.match(p.check, /79\.8/);
  assert.match(p.check, /\/workspaces\//);
  assert.equal(p.minPlan, 'free');
  // 따라 하기: 두 곳 실행 → pwd로 위치 비교 → Codespace 지우기
  const w = p.walkthrough.steps.map((x) => x.do + (x.see ?? '')).join(' ');
  for (const want of [/Upload files/, /Commit changes/, /Create codespace on main/, /79\.8/, /\/workspaces\/code-practice/, /Delete/]) assert.match(w, want);
});

test('5-10: 요청·응답 단계, 응답 읽기(이름: 값), 키를 두지 않는 자리, 보관은 5-13으로 잇는다', () => {
  const l = lessonOf('5-10');
  const text = bodyText(l);
  assert.match(text, /5-13/, '키를 넣어 두는 곳은 5-13에서');
  const [steps] = blocksOf(l, 'steps');
  assert.equal(steps.items.length, 3);
  const resp = blocksOf(l, 'list').find((b) => b.items.some((it) => it.head.includes('full_name')));
  assert.ok(resp, '응답 읽기 목록');
  const never = blocksOf(l, 'list').find((b) => b.items.some((it) => it.head === '코드 파일 안'));
  assert.deepEqual(never.items.map((it) => it.head), ['코드 파일 안', 'AI 대화창', 'GitHub 저장소', '화면 캡처']);
  assert.ok(['api', 'api-key', 'request', 'response', 'secret-key'].every((t) => l.terms.includes(t)));
});

test('5-10 실습: 키 없이 쓰는 공개 API에 브라우저로 요청하고, 비공개 저장소는 Not Found를 본다(무료)', () => {
  const p = lessonOf('5-10').practice;
  assert.equal(p.minPlan, 'free');
  assert.match(p.steps[0], /https:\/\/api\.github\.com\/repos\/microsoft\/vscode/);
  const w = p.walkthrough.steps.map((x) => x.do + (x.see ?? '') + (x.ifStuck ?? '')).join(' ');
  for (const want of [/api\.github\.com/, /full_name/, /private/, /code-practice/, /Not Found/, /rate limit/]) assert.match(w, want);
});

test('5-11: 데이터베이스 기록은 Git 커밋에도 GitHub 저장소에도 없다, 저장 흐름, 가짜 값 회원 표, 엑셀과 비교 표', () => {
  const l = lessonOf('5-11');
  assert.match(bodyText(l), /Git 커밋에도, GitHub 저장소에도 들어 있지 않아요/);
  const tables = blocksOf(l, 'table');
  const compare = tables.find((t) => t.head[0] === '비교');
  assert.deepEqual(compare.head, ['비교', '엑셀 표', '데이터베이스']);
  const members = tables.find((t) => t.head[0] === 'id');
  assert.ok(members, '회원 표 예시');
  assert.ok(members.rows.every((r) => /^회원[A-Z]$/.test(r[1])), '이름 칸은 가짜 값(회원A…)');
  assert.match(bodyText(l), /연습용 가짜 값/);
  const [flow] = blocksOf(l, 'flow');
  assert.ok(flow.steps.some((s) => s.includes('데이터베이스')));
  assert.match(bodyText(l), /5-13/, 'DB 주소도 시크릿 키(5-13)');
});

test('5-12: 배포는 선택이다 — 필수가 아니라는 강조, GitHub에 올리기와 배포(웹 주소) 비교 표', () => {
  const l = lessonOf('5-12');
  assert.match(l.title, /\(선택\)$/);
  assert.match(l.why.join(' '), /보여 주고 싶을 때만/);
  assert.ok(blocksOf(l, 'callout').some((c) => /필수가 아니라 선택/.test(c.text)));
  const [table] = blocksOf(l, 'table');
  assert.deepEqual(table.head, ['비교', 'GitHub에 올리기', '배포']);
  assert.match(table.rows.find((r) => r[0] === '무엇이 보이나').join(' '), /코드.*실행된/);
  assert.match(table.rows.find((r) => r[0] === '이 강의에서')[2], /보여 주고 싶을 때만/);
  assert.equal(l.practice, undefined, '선택 레슨이라 실습을 두지 않아요');
  const mis = l.quiz.find((q) => q.kind === 'misconception');
  assert.match(mis.choices[mis.answer], /선택/);
  // 호스팅 서비스 예, 키는 호스팅 환경 변수에(5-13), 배포 전 확인 목록(checklist)
  assert.match(bodyText(l), /Vercel/);
  assert.ok(blocksOf(l, 'steps')[0].items.some((s) => /환경 변수/.test(s) && /5-13/.test(s)));
  const [check] = blocksOf(l, 'checklist');
  assert.ok(check && check.items.length === 3, '배포 전 확인 목록');
  assert.match(check.items.map((it) => it.note ?? '').join(' '), /공식 요금 안내/);
  assert.doesNotMatch(JSON.stringify(check), /\d+\s*원|\$\d/, '요금 숫자를 지어내지 않아요');
});

test('5-13: 시크릿 키 정의 목록, 코드 vs 환경 변수 비교, secret 블록(넣는 곳·넣으면 안 되는 곳), 새었을 때 할 일 steps', () => {
  const l = lessonOf('5-13');
  assert.equal(l.title, '시크릿 키와 환경변수');
  const [def] = blocksOf(l, 'list');
  assert.deepEqual(def.items.map((it) => it.head), ['API 키', '데이터베이스 주소', '비밀번호·토큰']);
  assert.match(bodyText(l), /자동으로 찾아 가져가는 프로그램/);
  const [pair] = blocksOf(l, 'pair');
  assert.match(pair.left.label, /코드에 바로/);
  assert.match(pair.right.label, /환경 변수/);
  // secret 블록: 넣는 곳 = .env + .gitignore, 배포 서비스 환경 변수, GitHub Actions Secrets / 안 되는 곳 = 코드·채팅·캡처·GitHub
  const [secret] = blocksOf(l, 'secret');
  assert.ok(secret, 'secret 블록');
  assert.match(secret.name, /^[A-Z_]+$/, '키 이름만(값 없음)');
  const where = secret.where.join(' ');
  for (const want of [/\.env/, /\.gitignore/, /Environment Variables/, /Secrets and variables/]) assert.match(where, want);
  const never = secret.never.join(' ');
  for (const want of [/코드/, /채팅/, /캡처/, /GitHub/]) assert.match(never, want);
  // 새었을 때: 폐기 → 재발급 → 사용 내역
  const leak = l.sections.find((s) => /새었을 때/.test(s.title));
  const steps = leak.paragraphs.find((b) => b.type === 'steps').items;
  assert.match(steps[0], /폐기/);
  assert.match(steps[1], /새 키/);
  assert.ok(steps.some((s) => /사용 내역/.test(s)));
  assert.ok(['secret-key', 'environment-variable', 'env-file', 'gitignore'].every((t) => l.terms.includes(t)));
  assert.match(GLOSSARY.find((t) => t.id === 'secret-key').short, /시크릿 키/);
  assert.deepEqual(l.updates.map((u) => [u.date, u.level]), [['2026-12-06', 'added']]);
});

test('5-13 실습: .env 만들기 → .gitignore → process.env로 읽기 → git status 확인 순서, 값은 가짜뿐', () => {
  const p = lessonOf('5-13').practice;
  assert.equal(p.minPlan, 'free');
  const steps = p.walkthrough.steps.map((x) => x.do);
  const at = (re) => steps.findIndex((s) => re.test(s));
  const order = [at(/이름을 \.env로/), at(/새 파일 \.gitignore/), at(/process\.env/), at(/git status/)];
  assert.ok(order.every((i) => i >= 0), `단계 ${order}`);
  assert.deepEqual([...order].sort((a, b) => a - b), order, '순서대로');
  // 예시 값은 가짜: .env에 넣는 값은 fake-로 시작하고, 진짜 키 모양(sk-·ghp_·AKIA…)이 없어요
  const all = JSON.stringify(lessonOf('5-13'));
  const values = [...all.matchAll(/[A-Z_]+=([^\s"\\]+)/g)].map((m) => m[1]);
  assert.ok(values.length >= 1, '이름=값 예시');
  for (const v of values) assert.match(v, /^fake-/, `가짜 값만: ${v}`);
  assert.doesNotMatch(all, /sk-[A-Za-z0-9]|ghp_|github_pat_|AKIA|eyJ[A-Za-z0-9]|postgres:\/\//, '진짜 키·DB 주소 모양 없음');
  assert.match(p.walkthrough.need.join(' '), /진짜 키는 쓰지 않아요/);
  assert.match(p.prompt, /진짜 키는 넣지 않았어요/);
  assert.match(p.check, /\.env는 없는지/);
});

test('실습: 개념·선택 레슨(5-1·5-11·5-12)에는 없고, 손으로 해 보는 레슨에만 짧게(2~3단계, 무료)', () => {
  for (const id of CONCEPT_IDS) {
    assert.equal(lessonOf(id).practice, undefined, id);
    for (const lv of LEVELS) {
      const html = renderToStaticMarkup(h(LessonV3View, { lesson: lessonOf(id), level: lv }));
      assert.ok(html.includes(`id="mistakes-title">${T3.mistakes}<`), `${id} ${lv}`);
      assert.ok(!html.includes('practice-title'), `${id} ${lv}: 실습 칸 없음`);
    }
  }
  for (const id of PRACTICE_IDS) {
    const p = lessonOf(id).practice;
    assert.ok(p, id);
    assert.ok(p.steps.length >= 2 && p.steps.length <= 3, id);
    assert.ok(p.prompt.trim() && p.check.trim(), id);
    assert.equal(p.minPlan, 'free', id);
  }
});

test('5장 수준별 차이: 소제목 수준마다 2~4개, 왕초보만 용어 풀이', () => {
  for (const l of CH5) {
    const n = Object.fromEntries(LEVELS.map((lv) => [lv, v3Sections(l, lv).length]));
    for (const lv of LEVELS) assert.ok(n[lv] >= 2 && n[lv] <= 4, `${l.id} ${lv}: 소제목 ${n[lv]}개`);
    assert.equal(n.beginner0, n.beginner, l.id);
    assert.equal(n.advanced, n.intermediate, l.id);
    for (const s of l.sections.filter((x) => x.levels)) {
      assert.deepEqual(s.levels, ['intermediate', 'advanced'], l.id);
      assert.match(s.title, /^조금 더: /, l.id);
    }
    assert.ok(v3Sections(l, 'beginner0').some((s) => s.section.terms?.length), `${l.id}: 왕초보 용어 풀이 있음`);
    for (const lv of LEVELS) {
      const html = renderToStaticMarkup(h(LessonV3View, { lesson: l, level: lv }));
      assert.equal(html.includes('v3-terms'), lv === 'beginner0', `${l.id} ${lv}: 용어 풀이는 왕초보만`);
    }
  }
});

test('5장 용어: 왕초보 용어 풀이의 낱말은 용어사전에 있고 레슨 terms에도 있다, 새 용어는 5모듈', () => {
  const byWord = new Map(GLOSSARY.map((t) => [t.word, t]));
  for (const l of CH5) {
    for (const s of l.sections)
      for (const t of s.terms ?? []) {
        const g = byWord.get(t.word);
        assert.ok(g, `${l.id}: 용어사전에 '${t.word}' 없음`);
        assert.ok(l.terms.includes(g.id), `${l.id}: terms에 '${g.id}' 없음`);
      }
  }
  const ch5Ids = [
    'code', 'syntax', 'programming-language', 'file-extension', 'html', 'javascript', 'python', 'run', 'code-editor', 'vscode',
    'extension', 'terminal', 'command', 'local', 'online-runtime', 'nodejs', 'npm', 'library',
    // 5-7~5-12(Git·GitHub·GitHub에서 실행)
    'git', 'commit', 'repository', 'github', 'branch', 'push', 'pull', 'readme', 'issue', 'pull-request', 'github-actions',
    'codespaces', 'public-repository', 'gitignore', 'api', 'api-key', 'database', 'deploy',
    // 5-13(시크릿 키): 비밀 키는 7장에서 5장으로 옮겼어요(처음 나오는 곳이 5-10·5-13)
    'secret-key', 'environment-variable', 'env-file',
  ];
  for (const id of ch5Ids) assert.equal(GLOSSARY.find((t) => t.id === id)?.module, 5, id);
  assert.ok(lessonOf('5-1').terms.includes('library'));
  assert.match(GLOSSARY.find((t) => t.id === 'codespaces').short, /GitHub 쪽 컴퓨터/);
});

test('5장 체크: 레슨마다 1~2문제(상황 판단 포함, 종류 겹치지 않음), 보기 3개, 해설에 오답 이유까지', () => {
  for (const l of CH5) {
    assert.ok(l.quiz.length >= 1 && l.quiz.length <= 2, `${l.id}: 개념 확인 1~2문제`);
    assert.equal(new Set(l.quiz.map((q) => q.kind)).size, l.quiz.length, `${l.id}: 종류 겹치지 않음`);
    assert.ok(l.quiz.some((q) => q.kind === 'situation'), `${l.id}: 상황 판단`);
    const answers = new Set(l.quiz.map((q) => q.answer));
    assert.ok(answers.size >= 2, `${l.id}: 정답 위치가 한쪽에 몰리지 않아요`);
    for (const q of l.quiz) {
      assert.equal(q.choices.length, 3, `${l.id} ${q.q}`);
      assert.ok(q.why.length >= 80, `${l.id} ${q.q}: 해설에 오답 이유까지`);
    }
  }
});

test('5장 updates: 5-1~5-6은 예전 기록에 2026-12-06 major 두 번, 5-7~5-12는 added 뒤 다듬기 major, 새 5-13은 added 하나', () => {
  for (const id of OLD_IDS) {
    const l = lessonOf(id);
    assert.deepEqual(
      l.updates.map((u) => [u.date, u.level]),
      [
        ['2026-12-05', 'major'],
        ['2026-12-06', 'major'],
        ['2026-12-06', 'major'],
      ],
      l.id,
    );
    const last = l.updates.at(-1);
    assert.match(last.note, /^5장 다듬기\(진도 유지\)/, l.id);
    assert.ok(last.summary.some((s) => s.includes('끝낸 진도는 그대로예요')), l.id);
    assert.ok(last.summary.some((s) => s.includes(l.title)), `${l.id}: 제목을 summary에`);
  }
  for (const id of MID_IDS) {
    const l = lessonOf(id);
    assert.deepEqual(
      l.updates.map((u) => [u.date, u.level]),
      [
        ['2026-12-06', 'added'],
        ['2026-12-06', 'major'],
      ],
      id,
    );
    assert.equal(l.updates[0].summary, undefined, `${id}: added에는 summary를 쓰지 않아요`);
    const last = l.updates.at(-1);
    assert.match(last.note, /^5장 다듬기\(진도 유지\)/, id);
    assert.ok(last.summary.some((s) => s.includes('끝낸 진도는 그대로예요')), id);
    assert.ok(last.summary.some((s) => s.includes(l.title)), `${id}: 제목을 summary에`);
  }
  const l13 = lessonOf('5-13');
  assert.deepEqual(l13.updates.map((u) => [u.date, u.level]), [['2026-12-06', 'added']]);
  assert.equal(l13.updates[0].summary, undefined, '5-13: added에는 summary를 쓰지 않아요');
});

test('5장은 키 같은 실데이터·연락처를 쓰지 않고, AI·모델 이름은 5-5 실습 AI별 블록에만 쓴다', () => {
  for (const l of CH5) {
    const text = bodyText(l);
    assert.doesNotMatch(text, /sk-[A-Za-z0-9]{8,}|AKIA[0-9A-Z]{8,}|ghp_[A-Za-z0-9]{8,}/, `${l.id}: 키처럼 보이는 글자`);
    assert.doesNotMatch(text, /\d{2,3}-\d{3,4}-\d{4}|@[a-z0-9-]+\.[a-z]/i, `${l.id}: 연락처`);
    const practice = l.practice ? { ...l.practice, byAi: undefined } : undefined;
    const outsideByAi = JSON.stringify({ ...l, updates: undefined, practice });
    assert.doesNotMatch(outsideByAi, /ChatGPT|Claude|Gemini|GPT-\d|Opus|Sonnet|Haiku|Copilot/, `${l.id}: AI·모델 이름(본문은 AI와 상관없이 써요)`);
  }
});

// 5장 본문이 '○장에서 다뤄요'처럼 다른 장을 가리키면, 그 장 레슨에 그 주제가 실제로 있어야 해요.
// (예전에 5-9가 'Actions 설정은 9장에서'라고 했지만 9장에는 Actions가 없었어요.)
const CROSS_REF_TOPICS = {
  7: /PR|코딩 에이전트/,
  8: /인터넷에 올리기|배포/,
};
const chapterText = (n) =>
  readdirSync(new URL(`../content/lessons/${n}/`, import.meta.url))
    .filter((f) => f.endsWith('.json'))
    .map((f) => bodyText(JSON.parse(read(`content/lessons/${n}/${f}`))))
    .join('\n');

test('5장이 가리키는 다른 장(○장)에는 그 주제가 실제로 있고, Actions는 이름과 쓰임만 소개한다(9장 안내 없음)', () => {
  for (const l of CH5) {
    for (const [, n] of bodyText(l).matchAll(/(\d+)장/g)) {
      const ch = Number(n);
      if (ch === 5) continue;
      assert.ok(CROSS_REF_TOPICS[ch], `${l.id}: ${ch}장을 가리키는데 확인된 주제 목록에 없어요`);
      assert.match(chapterText(ch), CROSS_REF_TOPICS[ch], `${l.id}: ${ch}장에 가리킨 주제가 없어요`);
    }
  }
  // 9장은 Actions를 '예약 실행·자동 검사를 만나는 곳'으로만 짚고, 설명은 5-8을 가리켜요(2026-12-06 9장 다듬기).
  for (const m of chapterText(9).matchAll(/Actions[^"]{0,12}/g)) assert.match(m[0], /5-8/, `9장의 Actions 언급은 5-8을 가리켜요: ${m[0]}`);
  for (const id of ['5-8', '5-9']) assert.doesNotMatch(bodyText(lessonOf(id)), /9장/, `${id}: 9장에는 GitHub Actions 내용이 없어요`);
});
