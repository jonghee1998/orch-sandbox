// 10장 레슨(10-1~10-7, 졸업 프로젝트) 검사. 2026-12-06 개편(run #228 Step 1·2): 설명이 아니라 따라 하는 실전 가이드.
// - 일곱 레슨 모두 형식 3 스키마·분량·금지 표현·구조 검사와 본문 v3 문단 규칙(120자·2문장)을 통과해요.
// - 체크(quiz)는 0개예요. 화면에 '체크' 칸이 없고, 끝까지 보면 진도가 끝나요.
// - 10-1 아이디어 예시 표·고르는 기준 점검 목록·한 줄 정리 양식, 10-2 첫 요청 다섯 칸·화면 하나씩 순서·고쳐 달라는 문장·오류 붙이기,
//   10-3 GitHub → Vercel → 환경 변수 → Neon 도식·각자 하는 일 표·DB 빼는 분기, 10-4 GitHub → Vercel → Neon 따라 하기,
//   10-5 시크릿 키(secret)·Vercel → .env → Redeploy → 확인 따라 하기·샜을 때, 10-6 참고 사이트·디자인 메모·고치는 말·두 화면,
//   10-7 main 반영 → 자동 배포 → 주소, 배포 후 점검, 로그 보고 묻기, 다음에 고칠 것.
// - 최신 버튼 이름·요금 한도는 지어내지 않고 TODO(확인 필요)로 남겨요.
// - 진도는 되돌리지 않아요: 10-1~10-4는 id 그대로 2026-12-06 major + summary(진도 유지), 새 10-5~10-7은 added.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LessonV3View } from '../app/learn/[lesson]/LessonV3View.ts';
import { LEVELS, isLessonV3, validateLesson } from '../lib/curriculum.ts';
import { glossaryIds } from '../lib/glossary.ts';
import { lessonStyleProblems, v3BodyWarnings, v3StructureProblems } from '../lib/lesson-style.ts';
import { v3Sections } from '../lib/lesson-view.ts';
import { loadIconNames } from './helpers/icons.mjs';
import { assertDiagramDetail, updatesBeforeDetail } from './helpers/diagram-detail.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const lessonOf = (id) => JSON.parse(read(`content/lessons/10/${id}.json`));
const OLD_IDS = ['10-1', '10-2', '10-3', '10-4'];
const NEW_IDS = ['10-5', '10-6', '10-7'];
const IDS = [...OLD_IDS, ...NEW_IDS];
const CH10 = IDS.map(lessonOf);
const GLOSSARY = JSON.parse(read('content/glossary.json'));
const GLOSSARY_IDS = glossaryIds(GLOSSARY);
const ICONS = loadIconNames();
const TODO = 'TODO(확인 필요)';
const blocksOf = (l, type) => l.sections.flatMap((s) => s.paragraphs.filter((b) => typeof b === 'object' && b.type === type));
/** 학습자에게 보이는 레슨 글(변경 기록 updates는 예전 제목을 그대로 남겨서 빼요) */
const bodyText = (l) => JSON.stringify({ ...l, updates: undefined });
const render = (l, lv) => renderToStaticMarkup(h(LessonV3View, { lesson: l, level: lv }));

test('10장 일곱 레슨은 형식 3이고 스키마·분량·금지 표현·구조·본문 v3 문단 규칙을 통과한다(id·순서 그대로)', () => {
  assert.deepEqual(
    CH10.map((l) => [l.id, l.module]),
    IDS.map((id) => [id, 10]),
  );
  for (const l of CH10) {
    assert.equal(l.format, 3, l.id);
    assert.ok(isLessonV3(l), l.id);
    assert.deepEqual(validateLesson(l, GLOSSARY_IDS, ICONS), [], l.id);
    assert.deepEqual(lessonStyleProblems(l), [], l.id);
    assert.deepEqual(v3StructureProblems(l), [], l.id);
    assert.deepEqual(v3BodyWarnings(l), [], `${l.id}: 문단 120자·2문장 이하`);
    for (const key of ['summary', 'byLevel', 'diagram']) assert.equal(l[key], undefined, `${l.id}: ${key} 없음`);
  }
});

test('10장은 실전 가이드라 체크 문제가 0개이고, 화면에 체크 칸이 그려지지 않는다', () => {
  for (const l of CH10) {
    assert.deepEqual(l.quiz, [], `${l.id}: quiz 0개`);
    for (const lv of LEVELS) {
      const html = renderToStaticMarkup(h(LessonV3View, { lesson: l, level: lv, quiz: h('section', { id: 'quiz-slot' }, '체크') }));
      assert.ok(!html.includes('quiz-slot'), `${l.id} ${lv}: 체크 칸 없음(quiz 슬롯을 받아도 그리지 않음)`);
    }
  }
});

test('10-1: 아이디어 예시 6~8개 표, 고르는 기준 점검 목록(화면 3개 이하·데이터 1~2종류·로그인), 한 줄 정리 양식', () => {
  const l = lessonOf('10-1');
  const ideas = blocksOf(l, 'table')[0];
  assert.deepEqual(ideas.head, ['아이디어', '화면', '저장할 것', '로그인']);
  assert.ok(ideas.rows.length >= 6 && ideas.rows.length <= 8, `아이디어 ${ideas.rows.length}개`);
  for (const want of ['참석 체크', '가계부', '독서 기록', '운동 기록', '스터디 출석', '링크 모음'])
    assert.ok(ideas.rows.some((r) => r[0].includes(want)), want);
  const check = blocksOf(l, 'checklist')[0];
  assert.ok(check, '고르는 기준 점검 목록');
  const texts = check.items.map((it) => it.text);
  assert.ok(texts.some((t) => /화면이 3개 이하/.test(t)));
  assert.ok(texts.some((t) => /1~2종류/.test(t)));
  assert.ok(texts.some((t) => /로그인/.test(t)));
  const form = blocksOf(l, 'list').at(-1);
  assert.deepEqual(form.items.map((it) => it.head), ['만들 것', '쓰는 사람', '화면', '저장할 것', '로그인', '이번에 안 만들 것']);
  assert.equal(l.sections.at(-1).title, '내 아이디어를 한 줄로 적기');
});

test('10-2: 나쁜 요청/좋은 요청 비교, 첫 요청 다섯 칸과 원문 예시, 화면 하나씩 순서, 고쳐 달라는 문장, 오류 그대로 붙이기', () => {
  const l = lessonOf('10-2');
  // 나쁜/좋은 요청은 부탁 바꿔 보기(askswitch)로: 고르면 보낸 요청과 에이전트 답 예시가 바뀌어요
  assert.equal(l.lead_compare, undefined);
  const sw = blocksOf(l, 'askswitch')[0];
  assert.ok(sw && l.sections[0].paragraphs.includes(sw), '첫 소제목에 부탁 바꿔 보기');
  assert.deepEqual(sw.options.map((o) => o.label), ['나쁜 요청', '좋은 요청']);
  assert.match(sw.options[0].answer, /로그인/, '나쁜 요청 답: 말하지 않은 기능을 짐작으로 넣음');
  assert.match(sw.options[1].answer, /넣지 않았어요/, '좋은 요청 답: 하지 말 것을 지킴');
  assert.match(render(l, 'beginner'), /class="v3-sw"/);
  const five = ['만들 것', '화면', '저장할 것', '쓰는 서비스', '하지 말 것'];
  assert.deepEqual(blocksOf(l, 'list')[0].items.map((it) => it.head), five);
  // 원문 예시: 다섯 칸이 실습 프롬프트에 그대로 있어요(복사해 쓰는 원문)
  for (const head of five) assert.match(l.practice.prompt, new RegExp(`${head}:`), head);
  assert.match(l.practice.prompt, /계획으로 먼저 보여 줘/);
  const [order, stuck] = blocksOf(l, 'steps');
  assert.ok(order.items.some((s) => /1번 화면만/.test(s)), '화면 하나씩');
  assert.ok(order.items.some((s) => /커밋/.test(s)), '화면마다 저장 지점');
  assert.equal(blocksOf(l, 'table')[0].head[1], '이렇게 말해요');
  assert.ok(blocksOf(l, 'table')[0].rows.length >= 3);
  assert.match(stuck.items[0], /복사/);
  assert.ok(blocksOf(l, 'callout').some((c) => c.tone === 'caution' && /DATABASE_URL/.test(c.text)), '오류를 붙이기 전에 키 가리기');
});

test('10-3: GitHub → Vercel → 환경 변수 → Neon 도식 하나, 각자 하는 일 표, 데이터가 없으면 DB를 빼는 분기', () => {
  const l = lessonOf('10-3');
  const diagrams = l.sections.filter((s) => s.diagram);
  assert.equal(diagrams.length, 1, '도식 하나');
  assert.deepEqual(
    diagrams[0].diagram.nodes.map((n) => n.label),
    ['내 컴퓨터', 'GitHub 저장소', 'Vercel', '환경 변수', 'Neon Postgres'],
  );
  const roles = blocksOf(l, 'table')[0];
  assert.deepEqual(roles.rows.map((r) => r[0]), ['GitHub 저장소', 'Vercel', 'Neon Postgres', '환경 변수']);
  // 요금 한도는 지어내지 않아요
  for (const r of roles.rows) assert.doesNotMatch(r[3], /\d/, `${r[0]}: 요금 칸에 숫자 없음`);
  assert.ok(roles.rows.filter((r) => r[3].includes(TODO)).length >= 2, '무료 한도는 TODO');
  const pair = blocksOf(l, 'pair')[0];
  assert.equal(pair.left.label, 'DB 없이');
  assert.doesNotMatch(pair.left.title, /Neon/);
  assert.match(pair.right.title, /Neon/);
});

test('10-4: 준비물 목록 다음 따라 하기 세 개가 GitHub → Vercel → Neon 순서이고, 연결 확인으로 끝난다', () => {
  const l = lessonOf('10-4');
  assert.equal(l.sections[0].paragraphs.find((b) => b.type === 'checklist')?.title, '준비물');
  const walks = blocksOf(l, 'walkthrough');
  assert.equal(walks.length, 3, '따라 하기 세 개');
  const order = ['GitHub', 'Vercel', 'Neon'];
  walks.forEach((w, i) => {
    assert.match(w.goal, new RegExp(order[i]), `${i + 1}번째는 ${order[i]}`);
    for (const later of order.slice(i + 1)) assert.ok(!w.goal.startsWith(later), w.goal);
    assert.ok(w.steps.every((s) => s.see), `${order[i]}: 단계마다 성공 모습`);
    assert.ok(w.steps.some((s) => s.ifStuck), `${order[i]}: 막히면 있음`);
  });
  // 섹션 제목도 같은 순서(목차에 그대로 보여요)
  assert.deepEqual(l.sections.slice(1).map((s) => s.title.split(':')[0]), ['1. GitHub', '2. Vercel', '3. Neon']);
  // GitHub: 저장소 만들기 / Vercel: GitHub로 가입·Import / Neon: Vercel Storage에서 무료로 만들고 연결 확인
  assert.ok(walks[0].steps.some((s) => /New repository/.test(s.do)));
  assert.ok(walks[1].steps.some((s) => /Continue with GitHub/.test(s.do)));
  assert.ok(walks[1].steps.some((s) => /Import/.test(s.do)));
  assert.ok(walks[2].steps.some((s) => /Storage/.test(s.do)));
  assert.ok(walks[2].steps.some((s) => /Free/.test(s.do)));
  assert.ok(walks[2].steps.some((s) => /SELECT now\(\);/.test(s.do)), '연결 확인');
  assert.match(walks[2].done, /DATABASE_URL/);
  // 확실하지 않은 버튼 이름·한도는 TODO로
  const todos = JSON.stringify(walks).split(TODO).length - 1;
  assert.ok(todos >= 4, `TODO ${todos}개`);
  assert.match(render(l, 'beginner'), /SELECT now\(\);/);
});

test('10장 수준별 차이: 소제목 수준마다 1~4개, 왕초보만 용어 풀이', () => {
  for (const l of CH10) {
    for (const lv of LEVELS) {
      const n = v3Sections(l, lv).length;
      assert.ok(n >= 1 && n <= 4, `${l.id} ${lv}: 소제목 ${n}개`);
      assert.equal(render(l, lv).includes('v3-terms'), lv === 'beginner0', `${l.id} ${lv}: 용어 풀이는 왕초보만`);
    }
  }
});

test('10장 용어: 왕초보 용어 풀이의 낱말은 용어사전에 있고 레슨 terms에도 있다, Vercel·Neon은 10모듈', () => {
  const byWord = new Map(GLOSSARY.map((t) => [t.word, t]));
  for (const l of CH10) {
    for (const s of l.sections)
      for (const t of s.terms ?? []) {
        const g = byWord.get(t.word);
        assert.ok(g, `${l.id}: 용어사전에 '${t.word}' 없음`);
        assert.ok(l.terms.includes(g.id), `${l.id}: terms에 '${g.id}' 없음`);
      }
  }
  for (const id of ['vercel', 'neon', 'problem-statement', 'scope', 'milestone', 'regression-check', 'retrospective'])
    assert.equal(GLOSSARY.find((t) => t.id === id)?.module, 10, id);
});

test('10장이 가리키는 레슨 번호(예: 5-13, 10-2)는 실제로 있는 레슨이다', () => {
  for (const l of CH10) {
    const refs = new Set(bodyText(l).match(/(?<![\d,.-])\d{1,2}-\d{1,2}(?![\d-])/g) ?? []);
    for (const ref of refs) {
      const [m] = ref.split('-').map(Number);
      assert.doesNotThrow(() => read(`content/lessons/${m}/${ref}.json`), `${l.id}: ${ref} 레슨 없음`);
    }
  }
});

test('10장은 해요체이고, 지어낸 모델 이름·실데이터·실제 키·주소를 쓰지 않는다', () => {
  for (const l of CH10) {
    const text = bodyText(l);
    assert.doesNotMatch(text, /(합니다|습니다|입니다|됩니다)[.?]/, `${l.id}: 해요체`);
    assert.doesNotMatch(text, /ChatGPT|Claude|Gemini|GPT-\d|Opus|Sonnet|Haiku|Flash|Pro\b|Plus\b/, `${l.id}: 특정 AI·모델·요금제 이름`);
    assert.doesNotMatch(text, /\d{2,3}-\d{3,4}-\d{4}|@[a-z0-9-]+\.[a-z]|https?:\/\//i, `${l.id}: 연락처·실제 주소`);
    assert.doesNotMatch(text, /postgres(ql)?:\/\/|sk-[A-Za-z0-9]|\/Users\//, `${l.id}: 실제 DB 주소·키·경로`);
    assert.doesNotMatch(text, /\d[\d,]*\s?(원|달러)|\$\d/, `${l.id}: 요금 숫자를 지어내지 않음`);
    assert.doesNotMatch(JSON.stringify(l), /해 보기/, `${l.id}: 칸 이름 '해 보기' 없음`);
  }
});

test('10장 updates(2026-12-06): 10-1~10-4는 실전 가이드 major + summary(진도 유지), 예전 기록은 그대로', () => {
  for (const l of OLD_IDS.map(lessonOf)) {
    const first = l.updates.filter((u) => u.level === 'major' && u.note.includes('형식 3 개편(진도 유지)'));
    assert.equal(first.length, 1, `${l.id}: 2026-12-05 기록 유지`);
    assert.equal(first[0].date, '2026-12-05', l.id);
    assert.ok(l.updates.some((u) => u.date === '2026-12-06' && u.level === 'minor'), `${l.id}: 2026-12-06 minor 기록 유지`);
    const last = updatesBeforeDetail(l).at(-1);
    assert.deepEqual([last.date, last.level], ['2026-12-06', 'major'], l.id);
    assert.match(last.note, /10장 실전 가이드 개편\(진도 유지\)/, l.id);
    assert.ok(last.summary.length >= 1 && last.summary.length <= 3, l.id);
    assert.ok(last.summary.some((s) => s.includes('끝낸 진도는 그대로예요')), l.id);
  }
});

test('10-5: 5-13을 가리키고, 키 목록 표·secret 블록(DATABASE_URL)·따라 하기(Vercel → .env·.gitignore → Redeploy → 확인)·샜을 때 할 일', () => {
  const l = lessonOf('10-5');
  assert.match(l.why.join(' '), /5-13/);
  const secrets = blocksOf(l, 'secret');
  assert.equal(secrets.length, 1, 'secret 블록 하나');
  assert.equal(secrets[0].name, 'DATABASE_URL');
  assert.ok(secrets[0].where.some((w) => /Vercel/.test(w) && /Environment Variables/.test(w)), '넣는 곳: Vercel');
  assert.ok(secrets[0].where.some((w) => /\.env/.test(w) && /\.gitignore/.test(w)), '넣는 곳: .env(.gitignore)');
  assert.ok(blocksOf(l, 'table')[0].rows.some((r) => r[0] === 'DATABASE_URL'), '키 목록 표');
  const walks = blocksOf(l, 'walkthrough');
  assert.equal(walks.length, 1, '따라 하기 하나');
  const steps = walks[0].steps.map((s) => s.do);
  const at = (re) => steps.findIndex((d) => re.test(d));
  const order = [/Environment Variables/, /\.gitignore/, /\.env 파일/, /git status/, /Redeploy/, /새로고침/];
  const idx = order.map(at);
  assert.ok(idx.every((i) => i >= 0), `단계 찾기 ${idx}`);
  assert.deepEqual([...idx].sort((a, b) => a - b), idx, 'Vercel → .gitignore → .env → git status → Redeploy → 확인 순서');
  assert.ok(walks[0].steps.every((s) => s.see), '단계마다 성공 모습');
  assert.match(walks[0].done, /\.env/);
  // 샜을 때 할 일: 마지막 소제목, 키 값을 새로 만들고 → 바꿔 넣고 → 다시 배포
  const leak = l.sections.at(-1);
  assert.match(leak.title, /새었을 때/);
  const leakSteps = leak.paragraphs.find((b) => b.type === 'steps').items;
  assert.match(leakSteps[0], /비밀번호를 새로/);
  assert.ok(leakSteps.some((s) => /Redeploy/.test(s)));
  assert.ok(bodyText(l).includes(TODO), '확실하지 않은 버튼 이름은 TODO');
  const html = render(l, 'beginner');
  assert.match(html, /DATABASE_URL/);
});

test('10-6: 부탁 비교(뭉뚱그린 말/콕 집은 말), 참고 사이트 기준, 디자인 메모 양식, 고치는 말 표, 폰·컴퓨터 두 화면 점검', () => {
  const l = lessonOf('10-6');
  assert.deepEqual(l.lead_compare.rows.map((r) => r.tone), ['plain', 'good']);
  assert.match(l.lead_compare.rows[1].text, /그대로 둬/, '좋은 말에는 그대로 둘 것까지');
  const [sites, screens] = blocksOf(l, 'checklist');
  assert.match(sites.title, /참고 사이트/);
  assert.ok(sites.items.some((it) => /2~3곳/.test(it.text)));
  assert.ok(blocksOf(l, 'callout').some((c) => c.tone === 'caution' && /베껴/.test(c.text)), '베끼지 않기');
  const [form, fix] = blocksOf(l, 'table');
  assert.deepEqual(form.rows.map((r) => r[0]), ['분위기', '바탕색', '강조색', '글꼴', '글자 크기', '참고 사이트']);
  assert.equal(fix.head[1], '이렇게 말해요');
  assert.ok(fix.rows.length >= 3);
  // 실습 프롬프트는 디자인 메모 여섯 칸과 '기능은 건드리지 마'를 담아요
  for (const head of form.rows.map((r) => r[0])) assert.match(l.practice.prompt, new RegExp(`${head}:`), head);
  assert.match(l.practice.prompt, /기능 코드는 건드리지 마/);
  assert.match(screens.title, /두 화면/);
  assert.ok(screens.items.some((it) => /폰/.test(it.text)) && screens.items.some((it) => /컴퓨터/.test(it.text)), '폰·컴퓨터 둘 다');
  assert.match(l.sections.at(-1).title, /폰과 컴퓨터/);
});

test('10-7: main 반영 → Vercel 자동 배포 → 주소 확인, 배포 후 점검, 로그 보는 곳 표와 묻는 프롬프트, 다음에 고칠 것', () => {
  const l = lessonOf('10-7');
  assert.deepEqual(blocksOf(l, 'flow')[0].steps, ['main에 반영', 'Vercel 자동 배포', 'Ready 확인', '주소 열기']);
  const walk = blocksOf(l, 'walkthrough')[0];
  assert.match(walk.steps[0].do, /main/);
  assert.match(walk.steps[1].do, /Deployments/);
  assert.match(walk.steps.at(-1).do, /vercel\.app/);
  const check = blocksOf(l, 'checklist')[0];
  const texts = check.items.map((it) => it.text).join('\n');
  for (const want of [/가입/, /저장/, /새로고침/, /폰/]) assert.match(texts, want);
  const [logs, todo] = blocksOf(l, 'table');
  assert.equal(logs.head[1], '볼 곳');
  assert.ok(logs.rows.some((r) => /Build Logs/.test(r[1])) && logs.rows.some((r) => /Logs 탭/.test(r[1])), '빌드 로그·실행 로그');
  assert.deepEqual(todo.head, ['고칠 것', '어디서 봤나', '급한 정도']);
  assert.match(l.sections.at(-1).title, /다음에 고칠 것/);
  assert.match(l.practice.prompt, /로그/);
  assert.match(l.practice.prompt, /키·연결 주소는 지웠어/);
});

test('새 10-5~10-7은 added 기록 하나(summary 없음)이고, 용어 Redeploy·배포 로그·반응형 화면은 10모듈이다', () => {
  for (const id of NEW_IDS) {
    const l = lessonOf(id);
    assert.deepEqual(l.updates.map((u) => [u.date, u.level]), [['2026-12-06', 'added']], id);
    assert.equal(l.updates[0].summary, undefined, id);
  }
  for (const id of ['redeploy', 'deploy-log', 'responsive']) assert.equal(GLOSSARY.find((t) => t.id === id)?.module, 10, id);
});

test('10장 요약은 새 일곱 레슨 순서를 따르고, 레슨 총수는 파일 수로 센다(10장 7개)', () => {
  const m10 = JSON.parse(read('content/curriculum.json')).find((m) => m.id === 10);
  const keys = ['아이디어', '에이전트와 대화', '구조', '가입', '시크릿 키', '디자인', '배포하고 고치기'];
  const pos = keys.map((k) => m10.summary.indexOf(k));
  assert.ok(pos.every((p) => p >= 0), `요약에 빠진 말: ${keys.filter((_, i) => pos[i] < 0)}`);
  assert.deepEqual([...pos].sort((a, b) => a - b), pos, '레슨 순서대로');
  const files = readdirSync(new URL('../content/lessons/10/', import.meta.url)).filter((f) => f.endsWith('.json'));
  assert.equal(files.length, 7);
  assert.deepEqual(files.map((f) => f.replace('.json', '')).sort(), [...IDS].sort());
});

// 도식 칸을 누르면 보이는 설명(detail): 레슨 본문을 읽고 칸마다 한 단계 자세한 장면을 적었어요.
test('10-3: 이 레슨 도식은 detail 칸이 2개 이상이고 강조 칸에 detail이 있다(updates에 minor 한 줄)', () => {
  for (const id of ['10-3']) assertDiagramDetail(lessonOf(id));
});
