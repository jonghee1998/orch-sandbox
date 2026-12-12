// 7장 레슨(7-1~7-6, 코딩 에이전트) 검사. 2026-12-07 개편(run #226 Step 2): '핵심 + 장단점 + 따라 하기' 구성.
// - 여섯 레슨 모두 형식 3 스키마·분량·금지 표현·구조 검사와 본문 v3 문단 규칙(120자·2문장)을 통과해요.
// - 레슨마다 장단점(proscons) 블록 하나: 좋은 점·조심할 점 + 아래 한 줄 표(cost)에 토큰·기다리는 시간·요금·보안 같은 체감 비용.
//   요금·한도 숫자는 지어내지 않아요(cost 값에 숫자 없음, 요금은 '공식 안내 확인').
// - 여섯 레슨 모두 따라 하기(practice.walkthrough): 7-1에서 만든 agent-연습 폴더를 7-2·7-4·7-5·7-6이 이어 쓰고,
//   7-3은 연습 저장소를 클라우드 에이전트에 맡겨요. 무료로 되는 경로(Gemini CLI)가 기본, 다른 AI는 byAi에 TODO(확인 필요).
// - 체크는 판단이 필요한 만큼 1~2문제(상황 판단 꼭 하나), 자주 하는 실수는 3개.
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
const lessonOf = (id) => JSON.parse(read(`content/lessons/7/${id}.json`));
const IDS = ['7-1', '7-2', '7-3', '7-4', '7-5', '7-6'];
const CH7 = IDS.map(lessonOf);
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

test('7장 여섯 레슨은 형식 3이고 스키마·분량·금지 표현·구조·본문 v3 문단 규칙을 통과한다(id·순서 그대로)', () => {
  assert.deepEqual(
    CH7.map((l) => [l.id, l.module]),
    IDS.map((id) => [id, 7]),
  );
  for (const l of CH7) {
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
test('7장 모든 레슨에 장단점(proscons) 블록이 하나 있고, 모든 수준에 보인다', () => {
  for (const l of CH7) {
    const pcs = blocksOf(l, 'proscons');
    assert.equal(pcs.length, 1, `${l.id}: 장단점 하나`);
    const home = l.sections.find((s) => s.paragraphs.includes(pcs[0]));
    assert.equal(home.levels, undefined, `${l.id}: '조금 더'가 아닌 소제목에 둬요`);
    for (const lv of LEVELS) assert.ok(render(l, lv).includes('<div class="v3-pc">'), `${l.id} ${lv}`);
  }
});

test('장단점 아래 한 줄 표(cost)에는 체감 비용을 쓰고, 요금·한도 숫자는 지어내지 않는다', () => {
  const COST_LABELS = ['토큰', '기다리는 시간', '요금', '보안', '설정'];
  for (const l of CH7) {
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
  // 토큰은 에이전트에게 읽히고 되풀이되는 것(에이전트 자체·테스트·저장소·규칙 파일·자동 승인)을 다루는 레슨에서 꼭 짚어요.
  // 7-5는 복원 지점(설정·기다리는 시간·보안)이라 토큰 칸이 없어요.
  for (const id of ['7-1', '7-2', '7-3', '7-4', '7-6'])
    assert.ok(blocksOf(lessonOf(id), 'proscons')[0].cost.some((c) => c.label === '토큰'), id);
});

test('장단점이 다루는 기능: 에이전트(7-1)·테스트(7-2)·클라우드(7-3)·규칙 파일(7-4)·복원 지점(7-5)·자동 승인(7-6)', () => {
  const where = (id) => {
    const l = lessonOf(id);
    const pc = blocksOf(l, 'proscons')[0];
    return { pc, section: l.sections.find((s) => s.paragraphs.includes(pc)) };
  };
  assert.match(JSON.stringify(where('7-1').pc.cons), /토큰이 늘어요/);
  assert.match(where('7-2').section.title, /테스트/);
  assert.match(where('7-3').section.title, /클라우드/);
  assert.match(where('7-4').section.title, /규칙 파일/);
  assert.match(JSON.stringify(where('7-4').pc.cons), /권한으로 막아요\(7-6\)/);
  assert.match(where('7-5').section.title, /되돌리기/);
  assert.match(JSON.stringify(where('7-6').pc.cons), /프롬프트 주입/);
  assert.match(where('7-6').section.title, /권한/);
});

// ---------- 따라 하기(walkthrough) ----------
test('7장 여섯 레슨 모두 따라 하기(walkthrough)를 쓰고, 무료 경로가 기본이며 두루뭉술한 안내가 없다', () => {
  for (const l of CH7) {
    const p = l.practice;
    assert.ok(p, `${l.id}: 실습 있음`);
    assert.ok(p.steps.length >= 2 && p.steps.length <= 3, l.id);
    assert.ok(p.prompt.trim() && p.check.trim(), l.id);
    assert.equal(p.minPlan, 'free', `${l.id}: 무료로 되는 경로가 기본`);
    const w = p.walkthrough;
    assert.ok(w, `${l.id}: 따라 하기`);
    assert.ok(w.goal.trim() && w.done.trim(), l.id);
    assert.ok(w.need.length >= 2, l.id);
    assert.ok(w.steps.length >= 5, `${l.id}: 단계 5개 이상(구체적으로)`);
    assert.ok(w.steps.filter((s) => s.see).length >= 3, `${l.id}: 성공 모습 3개 이상`);
    assert.ok(w.steps.some((s) => s.ifStuck), `${l.id}: 막히면 하나 이상`);
    assert.doesNotMatch(JSON.stringify(w), /설정해 보세요|해 보세요/, `${l.id}: 두루뭉술한 안내 없음`);
  }
});

test('7-1 따라 하기: 연습 폴더를 커밋한 뒤 Gemini CLI를 깔아 켜고, 한 줄 고치게 해서 VS Code 변경 내역으로 확인한다', () => {
  const p = lessonOf('7-1').practice;
  const w = JSON.stringify(p.walkthrough);
  for (const want of ['agent-연습', 'npm install -g @google/gemini-cli', 'gemini', '처음 상태', '승인 상자', '변경 내역', 'Ctrl+C'])
    assert.ok(w.includes(want), want);
  const steps = p.walkthrough.steps.map((s) => s.do);
  assert.ok(steps.findIndex((s) => s.includes('커밋')) < steps.findIndex((s) => s.includes('npm install')), '설치 전에 저장 지점');
  assert.ok(p.walkthrough.steps.some((s) => s.do.includes(TODO) || s.ifStuck?.includes(TODO)), '화면 문구 TODO');
  // 다른 AI를 쓰는 사람: 실제 도구 이름과 설치 명령, 무료 여부는 TODO, 안 되면 Gemini CLI로
  assert.match(p.byAi.chatgpt.note, /Codex CLI/);
  assert.match(p.byAi.chatgpt.note, /@openai\/codex/);
  assert.match(p.byAi.claude.note, /Claude Code/);
  assert.match(p.byAi.claude.note, /@anthropic-ai\/claude-code/);
  for (const ai of ['chatgpt', 'claude', 'gemini']) assert.ok(p.byAi[ai].note.includes(TODO), ai);
  for (const ai of ['chatgpt', 'claude']) assert.match(p.byAi[ai].note, /안 되면 위 Gemini CLI로 해요/, ai);
});

test('7-2~7-6은 7-1의 agent-연습 폴더를 이어 쓰고(7-3은 연습 저장소), 앞 레슨 결과를 준비물로 적는다', () => {
  for (const id of ['7-2', '7-4', '7-5', '7-6']) {
    const w = lessonOf(id).practice.walkthrough;
    assert.ok(w.need.some((n) => n.includes('agent-연습')), `${id}: 연습 폴더`);
    assert.ok(w.need.some((n) => n.includes('7-1')), `${id}: 7-1에서 설치`);
  }
  const w3 = lessonOf('7-3').practice.walkthrough;
  assert.ok(w3.need.some((n) => n.includes('연습 저장소') && n.includes('5-8')));
});

test('7-2 따라 하기: 계획을 먼저 받고, 수정 → 테스트(check.mjs) → 변경 내역 → 커밋 순서로 간다', () => {
  const p = lessonOf('7-2').practice;
  assert.match(p.prompt, /아직 고치지 말고/);
  const steps = p.walkthrough.steps.map((s) => s.do).join(' | ');
  const order = ['그건 빼 줘', 'node check.mjs', '소스 제어', '커밋'];
  const idx = order.map((w) => steps.indexOf(w));
  for (const [i, n] of idx.entries()) assert.ok(n >= 0, order[i]);
  assert.deepEqual([...idx].sort((a, b) => a - b), idx, '순서');
});

test('7-3 따라 하기: 공식 안내로 요금제부터 확인하고, 연습 저장소 하나만 연결해 PR로 받은 뒤 연결을 끊는다', () => {
  const p = lessonOf('7-3').practice;
  const w = p.walkthrough;
  assert.match(w.steps[0].do, /공식 안내/);
  assert.ok(w.steps[0].ifStuck, '안 되면 멈추는 길');
  const text = JSON.stringify(w);
  for (const want of ['연습 저장소 하나만', 'Only select repositories', 'Files changed', '연결을 끊어요']) assert.ok(text.includes(want), want);
  assert.deepEqual(Object.keys(p.byAi).sort(), ['chatgpt', 'claude', 'gemini', 'none']);
  assert.match(p.byAi.chatgpt.note, /Codex/);
  assert.match(p.byAi.claude.note, /Claude Code/);
  assert.match(p.byAi.gemini.note, /Jules/);
  for (const ai of ['chatgpt', 'claude', 'gemini']) {
    assert.ok(p.byAi[ai].note.includes(TODO), ai);
    assert.equal(p.byAi[ai].paidOnly, undefined, `${ai}: 요금제는 1단계에서 확인`);
  }
});

test('7-4: 도구별 규칙 파일 이름 표(GEMINI.md·CLAUDE.md·AGENTS.md)와, 규칙 파일을 만들어 새 세션에서 지키는지 보는 따라 하기', () => {
  const l = lessonOf('7-4');
  const table = blocksOf(l, 'table').find((t) => t.head.includes('규칙 파일 이름'));
  assert.deepEqual(
    table.rows.map((r) => [r[0], r[1]]),
    [
      ['Gemini CLI', 'GEMINI.md'],
      ['Claude Code', 'CLAUDE.md'],
      ['Codex', 'AGENTS.md'],
    ],
  );
  const w = JSON.stringify(l.practice.walkthrough);
  for (const want of ['GEMINI.md', '다시 입력', '계획', '변경 내역']) assert.ok(w.includes(want), want);
  assert.match(l.practice.byAi.chatgpt.note, /AGENTS\.md/);
  assert.match(l.practice.byAi.claude.note, /CLAUDE\.md/);
  assert.match(l.practice.prompt, /완료 기준/);
});

test('7-5: 되돌리는 세 가지 방법 표, 넓은 부탁을 검토하고 VS Code·git restore로 되돌리는 따라 하기', () => {
  const l = lessonOf('7-5');
  const table = blocksOf(l, 'table')[0];
  assert.deepEqual(table.head, ['되돌리는 방법', '돌아가는 곳', '조심할 점']);
  assert.equal(table.rows.length, 3);
  assert.match(table.rows[1][0], /git restore/);
  assert.match(table.rows[2][0], /복원 지점/);
  const w = l.practice.walkthrough;
  assert.match(w.steps[0].do, /바뀐 파일이 없는지/);
  assert.ok(w.steps.some((s) => s.ifStuck?.includes('git restore index.html')));
  assert.doesNotMatch(l.practice.prompt, /완료 기준/, '일부러 넓게 부탁해요');
});

test('7-6: 비밀 키 블록(넣는 곳·넣으면 안 되는 곳), 가짜 키로 .gitignore와 에이전트 읽기를 따로 확인한다', () => {
  const l = lessonOf('7-6');
  const [secret] = blocksOf(l, 'secret');
  assert.ok(secret, '시크릿 키 블록');
  assert.ok(secret.where.some((x) => x.includes('.env')));
  assert.ok(secret.never.some((x) => x.includes('채팅')));
  const w = JSON.stringify(l.practice.walkthrough);
  for (const want of ['PRACTICE_KEY=fake-practice-value', '진짜 키는 쓰지 않아요', '.gitignore', '.env 파일을 지워요']) assert.ok(w.includes(want), want);
  assert.ok(blocksOf(l, 'callout').some((c) => /\.gitignore는 Git만 막아요/.test(c.text)));
  assert.ok(l.terms.includes('auto-approve'));
});

// ---------- 체크·자주 하는 실수 ----------
test('7장 체크는 1~2문제(상황 판단 꼭 하나), 보기 3개, 해설에 오답 이유까지', () => {
  for (const l of CH7) {
    assert.ok(l.quiz.length >= 1 && l.quiz.length <= 2, `${l.id}: 체크 ${l.quiz.length}개`);
    assert.ok(l.quiz.some((q) => q.kind === 'situation'), l.id);
    assert.equal(new Set(l.quiz.map((q) => q.kind)).size, l.quiz.length, `${l.id}: 종류마다 하나`);
    for (const q of l.quiz) {
      assert.equal(q.choices.length, 3, `${l.id} ${q.q}`);
      assert.ok(q.why.length >= 80, `${l.id} ${q.q}: 해설에 오답 이유까지`);
      assert.match(q.why, /그럴듯/, `${l.id} ${q.q}: 매력적인 오답이 왜 틀린지`);
    }
  }
});

test('7장 자주 하는 실수는 3개이고 모든 수준에서 칸이 보인다', () => {
  for (const l of CH7) {
    assert.equal(l.mistakes.length, 3, l.id);
    for (const lv of LEVELS) assert.ok(render(l, lv).includes(`id="mistakes-title">${T3.mistakes}<`), `${l.id} ${lv}`);
  }
});

// ---------- 본문 구조 ----------
test('작동 순서는 7-2에 번호 단계와 도식으로(읽기→계획→수정→테스트→PR), 도식은 7-2에만', () => {
  const l = lessonOf('7-2');
  const order = ['읽기', '계획', '수정', '테스트', 'PR'];
  const [steps] = blocksOf(l, 'steps');
  assert.deepEqual(
    steps.items.map((s) => s.split(':')[0]),
    order,
  );
  assert.match(steps.items[3], /미리 적어 둔 점검/);
  assert.match(steps.items[4], /커밋/);
  const withDiagram = l.sections.filter((s) => s.diagram);
  assert.equal(withDiagram.length, 1);
  assert.equal(withDiagram[0].diagram.kind, 'flow');
  assert.deepEqual(
    withDiagram[0].diagram.nodes.map((n) => n.label),
    order,
  );
  for (const x of CH7.filter((y) => y.id !== '7-2')) assert.equal(x.sections.filter((s) => s.diagram).length, 0, x.id);
});

test('7-2: PR은 커밋 묶음을 검토받으려고 올리는 요청으로 풀고, GitHub에 안 올리면 VS Code 변경 내역으로 본다', () => {
  const l = lessonOf('7-2');
  const pr = l.sections.find((s) => /PR/.test(s.title));
  assert.match(sectionText(pr), /저장 지점\(커밋\) 묶음을 검토받으려고 올리는 요청/);
  const prSteps = pr.paragraphs.find((b) => b.type === 'steps');
  for (const word of ['브랜치', 'push', '합치기']) assert.ok(JSON.stringify(prSteps).includes(word), word);
  assert.ok(blocksOf(l, 'callout').some((c) => /GitHub에 올리지 않고/.test(c.text)));
  for (const w of ['테스트', '변경 내역', 'PR(풀 리퀘스트)', '브랜치', '합치기(merge)'])
    assert.ok(l.sections.some((s) => s.terms?.some((t) => t.word === w)), `용어 풀이: ${w}`);
  assert.ok(l.quiz.some((q) => /PR/.test(q.q)));
});

test('7-1: 채팅 AI와 에이전트 비교 표, 만나는 세 자리(터미널·편집기·웹), 직접 할 일·맡길 일 두 칸 비교', () => {
  const l = lessonOf('7-1');
  assert.deepEqual(blocksOf(l, 'table')[0].head, ['할 일', '채팅 AI', '코딩 에이전트']);
  const meet = blocksOf(l, 'list')[0];
  assert.deepEqual(meet.items.map((i) => i.head), ['터미널(5-4)', '코드 편집기(5-3)', '웹 화면(5-8)']);
  const [pair] = blocksOf(l, 'pair');
  assert.deepEqual([pair.left.label, pair.right.label], ['직접 해요', '맡겨요']);
});

test('7-3: 로컬 vs 클라우드 비교 표, 로컬에서도 모델은 서버에 있다는 번호 단계, GitHub 올리기는 필수가 아님', () => {
  const l = lessonOf('7-3');
  const [table, ...rest] = blocksOf(l, 'table');
  assert.equal(rest.length, 0);
  assert.deepEqual(table.head.slice(1), ['로컬 실행', '클라우드 실행']);
  assert.ok(table.rows.length >= 3);
  assert.ok(l.sections.at(-1).paragraphs.some((b) => b.type === 'steps'));
  assert.ok(blocksOf(l, 'callout').some((c) => /필수가 아니에요/.test(c.text)));
  for (const id of ['cloud', 'server']) assert.ok(l.terms.includes(id), id);
});

test('7장 수준별 차이: 소제목 수준마다 3개(조금 더 없음), 왕초보만 용어 풀이', () => {
  for (const l of CH7) {
    for (const lv of LEVELS) assert.equal(v3Sections(l, lv).length, 3, `${l.id} ${lv}`);
    assert.equal(l.sections.filter((s) => s.levels).length, 0, `${l.id}: 조금 더 없음`);
    for (const lv of LEVELS) {
      const html = render(l, lv);
      assert.ok(html.includes('class="v3-toc"') && !html.includes(T3.learn) && !html.includes(T3.why), `${l.id} ${lv}`);
      assert.equal(html.includes('v3-terms'), lv === 'beginner0', `${l.id} ${lv}: 용어 풀이는 왕초보만`);
    }
  }
});

// ---------- 용어·말투·진도 ----------
test('7장 용어: 왕초보 용어 풀이의 낱말은 용어사전에 있고 레슨 terms에도 있다, 7장 용어는 7모듈', () => {
  const byWord = new Map(GLOSSARY.map((t) => [t.word, t]));
  for (const l of CH7)
    for (const s of l.sections)
      for (const t of s.terms ?? []) {
        const g = byWord.get(t.word);
        assert.ok(g, `${l.id}: 용어사전에 '${t.word}' 없음`);
        assert.ok(l.terms.includes(g.id), `${l.id}: terms에 '${g.id}' 없음`);
      }
  for (const id of ['coding-agent', 'test', 'diff', 'local-run', 'cloud-run', 'done-criteria', 'rules-file', 'rollback', 'session', 'merge', 'auto-approve', 'checkpoint'])
    assert.equal(GLOSSARY.find((t) => t.id === id)?.module, 7, id);
  // 시크릿 키는 5-13(5장 개편 #225)에서 처음 나오므로 7장보다 앞(≤7)이면 돼요.
  assert.ok((GLOSSARY.find((t) => t.id === 'secret-key')?.module ?? 99) <= 7, 'secret-key');
  assert.ok(lessonOf('7-2').terms.includes('merge'));
  assert.ok(lessonOf('7-5').terms.includes('checkpoint'));
});

test('7장이 가리키는 레슨 번호(예: 5-7, 6-6)는 실제로 있는 레슨이고, 1~7장 안이다', () => {
  for (const l of CH7) {
    const refs = new Set(bodyText(l).match(/(?<![\d,.-])\d{1,2}-\d{1,2}(?![\d-])/g) ?? []);
    for (const ref of refs) {
      const [m] = ref.split('-').map(Number);
      assert.ok(m >= 1 && m <= 7, `${l.id}: ${ref}`);
      assert.doesNotThrow(() => read(`content/lessons/${m}/${ref}.json`), `${l.id}: ${ref} 레슨 없음`);
    }
  }
});

test('7장은 5장(터미널·실행·Git·GitHub)과 6장(도구·하네스·승인)을 레슨 번호로 잇는다', () => {
  const need = {
    '7-1': ['5-3', '5-4', '5-6', '5-7', '6-1', '6-4', '6-5', '6-6'],
    '7-2': ['5-6', '5-7', '5-8', '5-9', '6-6', '7-1'],
    '7-3': ['1-3', '1-4', '5-5', '5-8', '5-9', '7-2'],
    '7-4': ['2-2', '5-7', '6-4', '6-5', '7-2', '7-6'],
    '7-5': ['5-7', '7-1', '7-2'],
    '7-6': ['5-7', '5-8', '5-10', '5-12', '6-1', '6-5', '6-6', '7-3'],
  };
  for (const [id, refs] of Object.entries(need)) {
    const body = bodyText(lessonOf(id));
    for (const ref of refs) assert.ok(body.includes(ref), `${id}: ${ref}`);
  }
});

test('7장은 해요체이고, 지어낸 모델 이름·요금 수치·실데이터·실제 주소를 쓰지 않는다', () => {
  for (const l of CH7) {
    const text = bodyText(l);
    assert.doesNotMatch(text, /(합니다|습니다|입니다|됩니다)[.?]/, `${l.id}: 해요체`);
    assert.doesNotMatch(text, /GPT-\d|Claude \d|Gemini \d|Opus|Sonnet|Haiku|Flash|Pro\b|Plus\b/, `${l.id}: 특정 모델·요금제 이름`);
    assert.doesNotMatch(text, /\$\d|\d+원|월 \d/, `${l.id}: 지어낸 요금`);
    assert.doesNotMatch(text, /\d{2,3}-\d{3,4}-\d{4}|@[a-z0-9-]+\.[a-z]|https?:\/\//i, `${l.id}: 연락처·실제 주소`);
    assert.doesNotMatch(text, /\/Users\/|C:\\\\Users|sk-[A-Za-z0-9]/, `${l.id}: 실제 경로·키`);
  }
});

test("7장 학습자 글에는 칸 이름 '해 보기'가 없고, 레슨 화면에도 없다", () => {
  for (const l of CH7) {
    assert.doesNotMatch(JSON.stringify(l), /해 보기/, l.id);
    for (const lv of LEVELS) assert.ok(!render(l, lv).includes('해 보기'), `${l.id} ${lv}`);
  }
});

test('7장 updates(2026-12-07): 여섯 레슨 모두 major + summary(진도 유지), 예전 기록은 그대로', () => {
  for (const l of CH7) {
    const first = l.updates.filter((u) => u.level === 'major' && u.note.includes('형식 3 개편(진도 유지)'));
    assert.equal(first.length, 1, `${l.id}: 2026-12-05 기록 유지`);
    assert.equal(first[0].date, '2026-12-05', l.id);
    assert.equal(l.updates.filter((u) => u.date === '2026-12-06').length, 1, `${l.id}: 2026-12-06 기록 유지`);
    const last = updatesBeforeDetail(l).at(-1);
    assert.deepEqual([last.date, last.level], ['2026-12-07', 'major'], l.id);
    assert.ok(last.summary.length >= 1 && last.summary.length <= 3, l.id);
    assert.ok(last.summary.some((s) => s.includes('끝낸 진도는 그대로예요')), l.id);
  }
});

// 도식 칸을 누르면 보이는 설명(detail): 레슨 본문을 읽고 칸마다 한 단계 자세한 장면을 적었어요.
test('7-2: 이 레슨 도식은 detail 칸이 2개 이상이고 강조 칸에 detail이 있다(updates에 minor 한 줄)', () => {
  for (const id of ['7-2']) assertDiagramDetail(lessonOf(id));
});
