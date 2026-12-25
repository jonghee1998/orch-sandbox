// 6장 레슨(6-1~6-6, AI에게 손 달아주기) 검사. 2026-12-07 개편(run #226 Step 1): '핵심 + 장단점 + 따라 하기' 구성.
// - 여섯 레슨 모두 형식 3 스키마·분량·금지 표현·구조 검사와 본문 v3 문단 규칙(120자·2문장)을 통과해요.
// - 레슨마다 장단점(proscons) 블록 하나: 좋은 점·조심할 점 + 아래 한 줄 표(cost)에 토큰·기다리는 시간·요금·보안 같은 체감 비용.
//   요금·한도 숫자는 지어내지 않아요(cost 값에 숫자 없음, 요금은 '공식 안내 확인').
// - 실습이 있는 6-1~6-5는 따라 하기(practice.walkthrough): 실제 도구 이름·화면 순서·성공 모습·막히면·끝난 모습.
//   6-6은 실습 없음: 승인 상자를 안전하게 띄울 무료 도구가 7장 설치 전이라 없고, 6-2 실습에서 승인 상자를 먼저 만나요.
// - 체크는 판단이 필요한 만큼 1~2문제(상황 판단 꼭 하나), 자주 하는 실수는 2~3개.
// - 진도는 되돌리지 않아요: id 그대로, 여섯 레슨 모두 2026-12-07 major + summary(진도 유지).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LessonV3View } from '../app/learn/[lesson]/LessonV3View.ts';
import { LEVELS, isLessonV3, validateLesson } from '../lib/curriculum.ts';
import { glossaryIds } from '../lib/glossary.ts';
import { lessonStyleProblems, v3BodyWarnings, v3StructureProblems } from '../lib/lesson-style.ts';
import { v3Sections } from '../lib/lesson-view.ts';
import { UI_TEXT } from '../lib/ui-text.ts';
import { loadIconNames } from './helpers/icons.mjs';
import { assertDiagramDetail, updatesBeforeDetail } from './helpers/diagram-detail.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const lessonOf = (id) => JSON.parse(read(`content/lessons/6/${id}.json`));
const IDS = ['6-1', '6-2', '6-3', '6-4', '6-5', '6-6'];
const CH6 = IDS.map(lessonOf);
const WITH_PRACTICE = ['6-1', '6-2', '6-3', '6-4', '6-5'];
const GLOSSARY = JSON.parse(read('content/glossary.json'));
const GLOSSARY_IDS = glossaryIds(GLOSSARY);
const ICONS = loadIconNames();
const T3 = UI_TEXT.lessonV3;
const TODO = 'TODO(확인 필요)';
const blocksOf = (l, type) => l.sections.flatMap((s) => s.paragraphs.filter((b) => typeof b === 'object' && b.type === type));
/** 학습자에게 보이는 레슨 글(변경 기록 updates는 예전 제목을 그대로 남겨서 빼요) */
const bodyText = (l) => JSON.stringify({ ...l, updates: undefined });
const sectionText = (s) => JSON.stringify(s.paragraphs);
const render = (l, lv) => renderToStaticMarkup(h(LessonV3View, { lesson: l, level: lv }));

test('6장 여섯 레슨은 형식 3이고 스키마·분량·금지 표현·구조·본문 v3 문단 규칙을 통과한다(id·순서 그대로)', () => {
  assert.deepEqual(
    CH6.map((l) => [l.id, l.module]),
    IDS.map((id) => [id, 6]),
  );
  for (const l of CH6) {
    assert.equal(l.format, 3, l.id);
    assert.ok(isLessonV3(l), l.id);
    assert.deepEqual(validateLesson(l, GLOSSARY_IDS, ICONS), [], l.id);
    assert.deepEqual(lessonStyleProblems(l), [], l.id);
    assert.deepEqual(v3StructureProblems(l), [], l.id);
    assert.deepEqual(v3BodyWarnings(l), [], `${l.id}: 문단 120자·2문장 이하`);
    for (const key of ['summary', 'byLevel', 'diagram']) assert.equal(l[key], undefined, `${l.id}: ${key} 없음`);
  }
});

// ---------- 장단점(proscons) ----------
test('6장 모든 레슨에 장단점(proscons) 블록이 하나 있고, 모든 수준에 보인다', () => {
  for (const l of CH6) {
    const pcs = blocksOf(l, 'proscons');
    assert.equal(pcs.length, 1, `${l.id}: 장단점 하나`);
    const home = l.sections.find((s) => s.paragraphs.includes(pcs[0]));
    assert.equal(home.levels, undefined, `${l.id}: '조금 더'가 아닌 소제목에 둬요`);
    for (const lv of LEVELS) assert.ok(render(l, lv).includes('<div class="v3-pc">'), `${l.id} ${lv}`);
  }
});

test('장단점 아래 한 줄 표(cost)에는 체감 비용을 쓰고, 요금·한도 숫자는 지어내지 않는다', () => {
  const COST_LABELS = ['토큰', '기다리는 시간', '요금', '보안', '설정'];
  for (const l of CH6) {
    const [pc] = blocksOf(l, 'proscons');
    assert.ok(pc.pros.length >= 2 && pc.cons.length >= 2, `${l.id}: 좋은 점·조심할 점 2개 이상`);
    assert.ok(pc.cost && pc.cost.length >= 3, `${l.id}: 한 줄 표 3칸 이상`);
    const labels = pc.cost.map((c) => c.label);
    for (const label of labels) assert.ok(COST_LABELS.includes(label), `${l.id}: 모르는 칸 '${label}'`);
    assert.ok(labels.includes('기다리는 시간'), `${l.id}: 기다리는 시간`);
    assert.ok(labels.includes('보안'), `${l.id}: 보안`);
    for (const c of pc.cost) assert.doesNotMatch(c.value, /\d/, `${l.id} ${c.label}: 숫자를 지어내지 않아요`);
    const fee = pc.cost.find((c) => c.label === '요금');
    if (fee) assert.match(fee.value, /공식 안내 확인/, `${l.id}: 요금은 공식 안내를 보라고 해요`);
  }
  // 토큰은 도구·연결·스킬·에이전트·지시문을 다루는 레슨(6-1~6-5)에서 꼭 짚어요.
  for (const id of WITH_PRACTICE) assert.ok(blocksOf(lessonOf(id), 'proscons')[0].cost.some((c) => c.label === '토큰'), id);
});

test('6-2 장단점: MCP·커넥터는 도구 설명이 대화마다 실려 토큰이 늘고, 외부 서비스 때문에 늦어지고, 넓은 권한이 위험하다', () => {
  const l = lessonOf('6-2');
  const [pc] = blocksOf(l, 'proscons');
  const cons = JSON.stringify(pc.cons);
  assert.match(cons, /도구 설명이 대화마다 실려요/);
  assert.match(cons, /외부 서비스에 다녀오는 동안/);
  assert.match(cons, /권한을 넓게 주면 위험해요/);
  const s = l.sections.find((x) => x.paragraphs.includes(pc));
  assert.match(sectionText(s), /도구의 설명은 대화마다/);
  // 장단점 소제목에 권한 세 단계 표와 숨은 문장 주의가 함께 있어요.
  assert.ok(s.paragraphs.some((b) => b.type === 'table'));
  assert.ok(s.paragraphs.some((b) => b.type === 'callout' && b.tone === 'caution' && /숨겨/.test(b.text) && /보내기 권한/.test(b.text)));
});

// ---------- 따라 하기(walkthrough) ----------
test('실습이 있는 6-1~6-5는 따라 하기(walkthrough)를 쓰고, 6-6은 실습 없이 체크로 넘어간다', () => {
  for (const id of WITH_PRACTICE) {
    const p = lessonOf(id).practice;
    assert.ok(p, `${id}: 실습 있음`);
    assert.ok(p.steps.length >= 2 && p.steps.length <= 3, id);
    assert.ok(p.check.trim(), id);
    assert.equal(p.minPlan, 'free', `${id}: 무료로 되는 경로가 기본`);
    const w = p.walkthrough;
    assert.ok(w, `${id}: 따라 하기`);
    assert.ok(w.goal.trim() && w.done.trim(), id);
    assert.ok(w.need.length >= 1, id);
    assert.ok(w.steps.length >= 4, `${id}: 단계 4개 이상(구체적으로)`);
    assert.ok(w.steps.filter((s) => s.see).length >= 2, `${id}: 성공 모습 2개 이상`);
    assert.ok(w.steps.some((s) => s.ifStuck), `${id}: 막히면 하나 이상`);
    assert.doesNotMatch(JSON.stringify(w), /설정해 보세요|해 보세요/, `${id}: 두루뭉술한 안내 없음`);
  }
  const six = lessonOf('6-6');
  assert.equal(six.practice, undefined);
  for (const lv of LEVELS) assert.ok(!render(six, lv).includes('practice-title'), `6-6 ${lv}: 실습 칸 없음`);
});

test('6-2 따라 하기: 무료 Claude 데스크톱 앱에 연습용 폴더 하나만 MCP 파일 서버로 잇고, 폴더 밖은 못 보는지 확인한 뒤 끊는다', () => {
  const p = lessonOf('6-2').practice;
  const w = JSON.stringify(p.walkthrough);
  for (const want of ['Claude 데스크톱 앱', 'claude_desktop_config.json', '@modelcontextprotocol/server-filesystem', 'mcp-연습', 'node -v', '다른 폴더'])
    assert.ok(w.includes(want), want);
  assert.match(p.walkthrough.done, /설정 파일에서 filesystem 부분을 지우고/);
  // 메뉴 이름·위치는 확실하지 않아 TODO, 회사 파일·개인 정보는 넣지 않게 해요.
  assert.ok(p.walkthrough.steps.some((s) => s.do.includes(TODO)), '메뉴 위치 TODO');
  assert.match(w, /개인 정보는 넣지 않아요/);
  // 다른 AI를 쓰는 사람에게는 이 실습을 무료 경로로 하라고 안내해요(요금제는 TODO).
  for (const ai of ['chatgpt', 'claude', 'gemini']) assert.ok(p.byAi[ai].note.includes(TODO), ai);
  assert.ok(lessonOf('6-2').terms.includes('mcp-server'));
});

test('6-1·6-5 따라 하기: 출처 날짜·계산기로 확인하고(6-1), 지시문을 넣기 전후 답을 견준다(6-5)', () => {
  const w1 = JSON.stringify(lessonOf('6-1').practice.walkthrough);
  for (const want of ['출처 링크', '날짜', '계산기']) assert.ok(w1.includes(want), want);
  const w5 = lessonOf('6-5').practice.walkthrough;
  assert.match(JSON.stringify(w5), /새 대화/);
  assert.match(w5.done, /토큰/);
  for (const ai of ['chatgpt', 'claude', 'gemini']) assert.ok(lessonOf('6-5').practice.byAi[ai].note.includes(TODO), ai);
});

test('6-3 실습은 연습용 가짜 스킬 설명서로 숨은 지시를 찾는다(실제 주소 없음), AI별 메뉴는 TODO', () => {
  const p3 = lessonOf('6-3').practice;
  assert.match(p3.prompt, /연습용 가짜 스킬/);
  assert.match(p3.prompt, /\(바깥 주소\)/);
  assert.doesNotMatch(p3.prompt, /https?:\/\//);
  assert.deepEqual(Object.keys(p3.byAi).sort(), ['chatgpt', 'claude', 'gemini']);
  for (const b of Object.values(p3.byAi)) assert.ok(b.note.includes(TODO));
});

// ---------- 체크·자주 하는 실수 ----------
test('6장 체크는 1~2문제(상황 판단 꼭 하나), 보기 3개, 해설에 오답 이유까지', () => {
  for (const l of CH6) {
    assert.ok(l.quiz.length >= 1 && l.quiz.length <= 2, `${l.id}: 체크 ${l.quiz.length}개`);
    assert.ok(l.quiz.some((q) => q.kind === 'situation'), l.id);
    for (const q of l.quiz) {
      assert.equal(q.choices.length, 3, `${l.id} ${q.q}`);
      assert.ok(q.why.length >= 80, `${l.id} ${q.q}: 해설에 오답 이유까지`);
    }
  }
});

test('6장 자주 하는 실수는 2~3개이고 모든 수준에서 칸이 보인다', () => {
  for (const l of CH6) {
    assert.ok(l.mistakes.length >= 2 && l.mistakes.length <= 3, l.id);
    for (const lv of LEVELS) assert.ok(render(l, lv).includes(`id="mistakes-title">${T3.mistakes}<`), `${l.id} ${lv}`);
  }
});

// ---------- 본문 구조 ----------
test('6-1: 모델 → AI 앱 → 외부 서비스 흐름 도식, 6-4: 되풀이 도식. 도식은 이 둘에만', () => {
  const s = lessonOf('6-1').sections.find((x) => x.diagram);
  assert.equal(s.levels, undefined);
  assert.equal(s.diagram.kind, 'flow');
  const labels = s.diagram.nodes.map((n) => n.label);
  assert.ok(labels.indexOf('모델') < labels.indexOf('AI 앱') && labels.indexOf('AI 앱') < labels.indexOf('외부 서비스'), labels.join(' → '));
  assert.match(sectionText(s), /AI 앱이라고 불러요/);
  assert.match(sectionText(s), /1-3/);
  assert.equal(lessonOf('6-4').sections.find((x) => x.diagram).diagram.kind, 'cycle');
  for (const x of CH6.filter((y) => !['6-1', '6-4'].includes(y.id))) assert.equal(x.sections.filter((y) => y.diagram).length, 0, x.id);
});

test('비교는 두 칸 비교(pair)로: 도구를 켤 때·꺼도 될 때(6-1), 에이전트에 맡길 일·아닌 일(6-4)', () => {
  const p1 = blocksOf(lessonOf('6-1'), 'pair')[0];
  assert.deepEqual([p1.left.label, p1.right.label], ['꺼도 돼요', '켜요']);
  const p4 = blocksOf(lessonOf('6-4'), 'pair')[0];
  assert.deepEqual([p4.left.label, p4.right.label], ['맡기지 않아요', '맡겨요']);
});

test('6-2: 커넥터 → MCP → 연결의 값(장단점·권한) → 만든 곳 순서, 앞 레슨(6-1 도구·5-10 API)에 잇는다', () => {
  const l = lessonOf('6-2');
  const titles = l.sections.map((s) => s.title);
  assert.equal(titles.length, 4);
  assert.match(titles[0], /커넥터/);
  assert.match(titles[1], /^MCP/);
  assert.match(titles[2], /비용/);
  assert.match(titles[3], /연결 관리/);
  const first = sectionText(l.sections[0]);
  for (const ref of ['6-1', '5-10', 'API']) assert.ok(first.includes(ref), ref);
  const meet = l.sections[0].paragraphs.find((b) => b.type === 'list');
  assert.deepEqual(meet.items.map((i) => i.head), ['설정 화면', '대화 중 안내', '허락 화면']);
  const mcp = l.sections[1].paragraphs.find((b) => b.type === 'list');
  assert.deepEqual(mcp.items.map((i) => i.head), ['MCP가 없으면', 'MCP가 있으면', 'MCP 서버']);
});

test('6-5: 하네스 네 부품 표와 7장 연결, 지시문 장단점 뒤에 권한으로 막으라는 주의', () => {
  const l = lessonOf('6-5');
  const table = blocksOf(l, 'table')[0];
  assert.deepEqual(table.head, ['부품', '하는 일', '없으면', '7장에서 만나는 곳']);
  assert.deepEqual(
    table.rows.map((r) => r[0]),
    ['도구', '지시문', '맥락 관리', '권한과 승인'],
  );
  const body = bodyText(l);
  for (const ref of ['6-1', '6-2', '6-4', '7-1', '7-3', '7-4', '7-6', '2-2에서 본 컨텍스트 창', '권한 설정']) assert.ok(body.includes(ref), ref);
  const rules = l.sections.find((s) => s.paragraphs.some((b) => b.type === 'proscons'));
  assert.match(rules.title, /규칙 파일과 권한/);
  assert.ok(rules.paragraphs.some((b) => b.type === 'callout' && b.tone === 'caution'));
  assert.match(l.sections.at(-1).title, /7장/);
});

test('6-6: 내 계정 → 승인 요청 → 다시 묻지 않기 → 샌드박스(장단점) 순서, 승인 버튼 표', () => {
  const l = lessonOf('6-6');
  const titles = l.sections.map((s) => s.title);
  assert.equal(titles.length, 4);
  assert.match(titles[0], /계정 권한/);
  assert.match(titles[1], /승인 요청/);
  assert.match(titles[2], /다시 묻지 않기/);
  assert.match(titles[3], /샌드박스/);
  assert.deepEqual(
    blocksOf(l, 'table')[0].rows.map((r) => r[0]),
    ['예(이번만)', '예, 다시 묻지 않기', '아니요'],
  );
  assert.match(l.why.join(' '), /내 계정의 권한/);
  assert.ok(l.sections[3].paragraphs.some((b) => b.type === 'proscons'));
  assert.ok(l.sections[3].paragraphs.some((b) => b.type === 'callout' && b.tone === 'caution'));
  for (const ref of ['5-4', '6-5', '7-3']) assert.ok(bodyText(l).includes(ref), ref);
});

test('6장 수준별 차이: 소제목 수준마다 2~4개, 왕초보만 용어 풀이, 조금 더 소제목은 6-1·6-3에만(보통·숙련자)', () => {
  const WITH_MORE = ['6-1', '6-3'];
  for (const l of CH6) {
    const n = Object.fromEntries(LEVELS.map((lv) => [lv, v3Sections(l, lv).length]));
    for (const lv of LEVELS) assert.ok(n[lv] >= 2 && n[lv] <= 4, `${l.id} ${lv}: 소제목 ${n[lv]}개`);
    const more = l.sections.filter((s) => s.levels);
    assert.equal(more.length, WITH_MORE.includes(l.id) ? 1 : 0, `${l.id}: 조금 더 소제목 수`);
    for (const m of more) {
      assert.deepEqual(m.levels, ['intermediate', 'advanced'], l.id);
      assert.match(m.title, /^조금 더: /, l.id);
    }
    for (const lv of LEVELS) assert.equal(render(l, lv).includes('v3-terms'), lv === 'beginner0', `${l.id} ${lv}: 용어 풀이는 왕초보만`);
  }
});

// ---------- 용어·말투·진도 ----------
test('6장 용어: 왕초보 용어 풀이의 낱말은 용어사전에 있고 레슨 terms에도 있다, 6장 용어는 6모듈', () => {
  const byWord = new Map(GLOSSARY.map((t) => [t.word, t]));
  for (const l of CH6) {
    for (const s of l.sections)
      for (const t of s.terms ?? []) {
        const g = byWord.get(t.word);
        assert.ok(g, `${l.id}: 용어사전에 '${t.word}' 없음`);
        assert.ok(l.terms.includes(g.id), `${l.id}: terms에 '${g.id}' 없음`);
      }
  }
  for (const id of ['tool-use', 'prompt-injection', 'mcp', 'mcp-server', 'connector', 'permission', 'least-privilege', 'plugin', 'skill', 'agent', 'harness', 'sandbox', 'approval-prompt', 'ai-app', 'instructions', 'context-management', 'executable', 'hook'])
    assert.equal(GLOSSARY.find((t) => t.id === id)?.module, 6, id);
});

test('6장이 가리키는 레슨 번호(예: 5-10, 7-4)는 실제로 있는 레슨이고, 1~7장 안이다', () => {
  for (const l of CH6) {
    const refs = new Set(bodyText(l).match(/(?<![\d,.-])\d{1,2}-\d{1,2}(?![\d-])/g) ?? []);
    for (const ref of refs) {
      const [m] = ref.split('-').map(Number);
      assert.ok(m >= 1 && m <= 7, `${l.id}: ${ref}`);
      assert.doesNotThrow(() => read(`content/lessons/${m}/${ref}.json`), `${l.id}: ${ref} 레슨 없음`);
    }
  }
});

test('6장은 해요체이고, 지어낸 모델 이름·실데이터·실제 주소를 쓰지 않는다', () => {
  for (const l of CH6) {
    const text = bodyText(l);
    assert.doesNotMatch(text, /(합니다|습니다|입니다|됩니다)[.?]/, `${l.id}: 해요체`);
    assert.doesNotMatch(text, /GPT-\d|Claude \d|Gemini \d|Opus|Sonnet|Haiku|Flash|Pro\b|Plus\b/, `${l.id}: 특정 모델·요금제 이름`);
    assert.doesNotMatch(text, /\d{2,3}-\d{3,4}-\d{4}|@[a-z0-9-]+\.[a-z]|https?:\/\//i, `${l.id}: 연락처·실제 주소`);
    assert.doesNotMatch(text, /\/Users\/|C:\\\\Users|sk-[A-Za-z0-9]/, `${l.id}: 실제 경로·키`);
  }
});

test("6장 학습자 글에는 칸 이름 '해 보기'가 없다", () => {
  for (const l of CH6) assert.doesNotMatch(JSON.stringify(l), /해 보기/, l.id);
});

test('6장 updates(2026-12-07): 여섯 레슨 모두 major + summary(진도 유지), 예전 기록은 그대로', () => {
  for (const l of CH6) {
    const first = l.updates.filter((u) => u.level === 'major' && u.note.includes('형식 3 개편(진도 유지)'));
    assert.equal(first.length, 1, `${l.id}: 2026-12-05 기록 유지`);
    assert.equal(first[0].date, '2026-12-05', l.id);
    const last = updatesBeforeDetail(l).at(-1);
    assert.deepEqual([last.date, last.level], ['2026-12-07', 'major'], l.id);
    assert.ok(last.summary.length >= 1 && last.summary.length <= 3, l.id);
    assert.ok(last.summary.some((s) => s.includes('끝낸 진도는 그대로예요')), l.id);
    assert.equal(l.updates.filter((u) => u.date === '2026-12-06').length, 1, `${l.id}: 2026-12-06 기록 유지`);
  }
});

// 도식 칸을 누르면 보이는 설명(detail): 레슨 본문을 읽고 칸마다 한 단계 자세한 장면을 적었어요.
test('6-1·6-4: 이 레슨 도식은 detail 칸이 2개 이상이고 강조 칸에 detail이 있다(updates에 minor 한 줄)', () => {
  for (const id of ['6-1', '6-4']) assertDiagramDetail(lessonOf(id));
});
