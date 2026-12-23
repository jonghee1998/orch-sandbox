import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  AI_IDS,
  LEVELS,
  promiseErrors,
  validateCurriculum,
  validateLesson,
} from '../lib/curriculum.ts';
import { loadIconNames } from './helpers/icons.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const curriculum = JSON.parse(read('content/curriculum.json'));
const ICONS = loadIconNames();
const GLOSSARY = new Set(['server', 'cloud']);

// ---------- 정상 가짜 레슨 ----------
const WHY_OK =
  '정답은 레슨에서 본 장면과 그대로 맞기 때문입니다. 가장 그럴듯한 오답은 내 기기 탓으로 보지만, 실제로는 멀리 있는 컴퓨터 쪽 사정이라 틀립니다.';

function level(levelId) {
  const block = (extra = {}) => ({
    steps: ['가짜 단계 하나', '가짜 단계 둘'],
    prompt: '이 가짜 메모를 세 줄로 정리해 줘.',
    ...extra,
  });
  return {
    explain: ['가짜 설명 문단입니다.', '두 번째 문단입니다.'],
    practice: {
      common: '가짜 메모를 AI에 붙여 넣고 요약을 받아 봅니다.',
      check: '요약이 원래 메모의 세 가지 할 일을 모두 담았는지 비교합니다.',
      ...(levelId === 'advanced'
        ? { selfCheck: ['할 일 세 개가 빠짐없이 있다', '원문에 없는 내용을 지어내지 않았다'] }
        : {}),
      material: '가짜 메모: 우유 사기, 화분 물 주기, 택배 받기',
      minPlan: 'free',
      load: 'light',
      byAi: {
        chatgpt: block(),
        claude: block(),
        gemini: block(),
        none: block({ via: 'gemini' }),
      },
    },
    quiz: [
      { kind: 'situation', q: '상황 문제?', choices: ['가', '나', '다'], answer: 0, why: WHY_OK },
      { kind: 'misconception', q: '오해 문제?', choices: ['가', '나', '다', '라'], answer: 3, why: WHY_OK },
      { kind: 'apply', q: '적용 문제?', choices: ['가', '나', '다'], answer: 1, why: WHY_OK },
    ],
    misconception: '많이들 내 폰에서 다 처리된다고 생각하지만 실제로는 아닙니다.',
  };
}

function goodLesson() {
  return {
    id: '1-1',
    module: 1,
    title: '가짜 레슨',
    summary: ['첫 줄', '둘째 줄', '셋째 줄'],
    diagram: {
      kind: 'compare',
      caption: '식당 주방과 서버 비교',
      rows: ['비유', '실제'],
      nodes: [
        { icon: 'chef-hat', label: '주방', row: 0, col: 0 },
        { icon: 'hard-drives', label: '서버', note: '멀리 있는 컴퓨터', row: 1, col: 0, emphasis: true },
      ],
    },
    byLevel: Object.fromEntries(LEVELS.map((l) => [l, level(l)])),
    terms: ['server'],
    updates: [{ date: '2026-12-03', level: 'minor', note: '가짜 업데이트' }],
  };
}

const errorsOf = (mutate, icons = ICONS) => {
  const l = goodLesson();
  mutate(l);
  return validateLesson(l, GLOSSARY, icons);
};
const hasError = (errs, re) =>
  assert.ok(errs.some((e) => re.test(e)), `기대 오류 ${re} 없음. 실제: ${JSON.stringify(errs)}`);

// ---------- (a) curriculum.json ----------
test('(a) content/curriculum.json은 validateCurriculum을 통과한다', () => {
  assert.deepEqual(validateCurriculum(curriculum), []);
  assert.equal(curriculum.length, 10);
});

test('validateCurriculum은 잘못된 목록을 잡고 예외를 던지지 않는다', () => {
  assert.ok(validateCurriculum(null).length > 0);
  assert.ok(validateCurriculum('x').length > 0);
  assert.ok(validateCurriculum([{ id: 2, title: 'a', summary: 'b' }]).length > 0);
  const dup = curriculum.map((m) => ({ ...m }));
  dup[1].id = 1;
  assert.ok(validateCurriculum(dup).length > 0);
  const empty = curriculum.map((m) => ({ ...m }));
  empty[0].title = '  ';
  assert.ok(validateCurriculum(empty).length > 0);
  assert.ok(validateCurriculum([null, 3, []]).length > 0);
});

test('promise: 10개 장 모두 해요체 한 문장, 쉼표 2개 이하, 40자 안팎, 장마다 달라요', () => {
  for (const m of curriculum) {
    assert.equal(typeof m.promise, 'string', `${m.id}장 promise 없음`);
    assert.deepEqual(promiseErrors(m.promise), [], `${m.id}장: ${m.promise}`);
    assert.ok((m.promise.match(/,/g) ?? []).length <= 2, `${m.id}장 쉼표 3개 이상`);
    assert.match(m.promise, /요\.$/, `${m.id}장 해요체 아님`);
    assert.doesNotMatch(m.promise, /니다/, `${m.id}장 합니다체`);
    assert.notEqual(m.promise, m.summary);
  }
  assert.equal(new Set(curriculum.map((m) => m.promise)).size, 10);
});

test('validateCurriculum은 promise 없음·쉼표 나열·합니다체·두 문장을 잡는다', () => {
  const withPromise = (p) => curriculum.map((m, i) => (i === 0 ? { ...m, promise: p } : { ...m }));
  const bad = (p, re) => {
    const errs = validateCurriculum(withPromise(p));
    assert.ok(errs.some((e) => re.test(e)), `기대 오류 ${re} 없음: ${JSON.stringify(errs)}`);
  };
  bad(undefined, /promise가 비어/);
  bad('   ', /promise가 비어/);
  bad('파일 주기, 대화 저장, 클라우드, 올려도 되는 것을 배울 수 있어요.', /쉼표/);
  bad('AI에게 파일을 주고 올려도 되는 것을 가릴 수 있습니다.', /해요체|합니다/);
  bad('AI에게 파일을 줘요. 올려도 되는 것을 가릴 수 있어요.', /한 문장/);
  bad('파일을 줘요.', /자여야/);
  bad('AI에게 **파일**을 주고 올려도 되는 것을 가릴 수 있어요.', /굵게/);
  assert.deepEqual(validateCurriculum(withPromise('AI에게 파일을 주고, 올려도 되는 것을 가릴 수 있어요.')), []);
});

// ---------- (b) PROJECT_PLAN.md 표 ----------
function planRows() {
  const md = read('docs/PROJECT_PLAN.md');
  const start = md.indexOf('## 커리큘럼');
  const section = md.slice(start, md.indexOf('\n## ', start + 1));
  return section
    .split('\n')
    .filter((line) => /^\|\s*\d+\s*\|/.test(line))
    .map((line) => {
      const cells = line.split('|').slice(1, -1).map((c) => c.trim());
      return { id: Number(cells[0]), title: cells[1], summary: cells.slice(2).join('|') };
    });
}

test('(b) PROJECT_PLAN.md 커리큘럼 표가 curriculum.json과 같다(번호·제목·핵심 내용)', () => {
  const rows = planRows();
  assert.equal(rows.length, 10);
  assert.deepEqual(
    rows,
    curriculum.map((m) => ({ id: m.id, title: m.title, summary: m.summary })),
  );
});

// ---------- (c) architecture.json 표 ----------
test('(c) architecture.json "10개 모듈" 표의 번호·제목이 curriculum.json과 같다', () => {
  const arch = JSON.parse(read('docs/architecture.json'));
  const section = arch.sections.find((s) => s.title === '10개 모듈');
  assert.ok(section, '10개 모듈 절 없음');
  const table = section.blocks.find((b) => b.type === 'table');
  const rows = table.rows.map((r) => ({ id: Number(r[0]), title: r[1] }));
  assert.deepEqual(rows, curriculum.map((m) => ({ id: m.id, title: m.title })));
});

test('architecture.json 레슨·퀴즈·용어 위치 칸에 커리큘럼 파일 역할이 적혀 있다', () => {
  const arch = JSON.parse(read('docs/architecture.json'));
  const rows = arch.sections.flatMap((s) => s.blocks).filter((b) => b.type === 'table').flatMap((b) => b.rows);
  const row = rows.find((r) => r[0] === '레슨·퀴즈·용어');
  assert.ok(row);
  assert.match(row[1], /content\/curriculum\.json/);
  assert.match(row[1], /content\/lessons\//);
});

// ---------- 상수 ----------
test('AI_IDS·LEVELS 순서', () => {
  assert.deepEqual([...AI_IDS], ['chatgpt', 'claude', 'gemini', 'none']);
  assert.deepEqual([...LEVELS], ['beginner0', 'beginner', 'intermediate', 'advanced']);
});

// ---------- (d) 정상 레슨 ----------
test('(d) 정상 가짜 레슨(도식·실제 아이콘·none.via 포함)은 오류 0건', () => {
  assert.ok(ICONS.has('chef-hat') && ICONS.has('hard-drives'));
  assert.deepEqual(validateLesson(goodLesson(), GLOSSARY, ICONS), []);
  assert.deepEqual(validateLesson(goodLesson(), GLOSSARY), []);
});

test('유료 실습에 freeAlt가 있으면 통과', () => {
  const errs = errorsOf((l) => {
    const p = l.byLevel.beginner.practice;
    p.minPlan = 'paid';
    p.byAi.chatgpt.paidOnly = true;
    p.byAi.none.via = 'chatgpt';
    p.byAi.none.paidOnly = true;
    p.freeAlt = '개념만 따라 하기: 종이에 적어 비교합니다.';
  });
  assert.deepEqual(errs, []);
});

// ---------- (e) 잘못된 예시 ----------
test('(e) 빠진 수준', () => {
  hasError(errorsOf((l) => delete l.byLevel.intermediate), /intermediate/);
});
test('(e) 빠진 AI 키', () => {
  hasError(errorsOf((l) => delete l.byLevel.beginner.practice.byAi.claude), /byAi\.claude/);
});
test('(e) quiz 2개', () => {
  hasError(errorsOf((l) => l.byLevel.beginner.quiz.pop()), /quiz.*3개/);
});
test('(e) kind 중복', () => {
  hasError(errorsOf((l) => (l.byLevel.beginner.quiz[2].kind = 'situation')), /kind/);
});
test('(e) answer 범위 밖(choices.length와 같은 값)', () => {
  hasError(
    errorsOf((l) => {
      const q = l.byLevel.beginner.quiz[0];
      q.answer = q.choices.length;
    }),
    /answer/,
  );
});
test('(e) 중복 보기', () => {
  hasError(errorsOf((l) => (l.byLevel.beginner.quiz[0].choices = ['가', '가', '다'])), /중복/);
});
test("(e) '모두 정답' 보기", () => {
  hasError(errorsOf((l) => (l.byLevel.beginner.quiz[0].choices[2] = '모두 정답')), /모두 정답/);
});
test('(e) why 40자 미만', () => {
  hasError(errorsOf((l) => (l.byLevel.beginner.quiz[0].why = '짧은 해설')), /why/);
});
test('(e) 없는 용어', () => {
  hasError(errorsOf((l) => l.terms.push('no-such-term')), /no-such-term/);
});
test("(e) freeAlt 없는 minPlan 'paid'", () => {
  hasError(errorsOf((l) => (l.byLevel.beginner.practice.minPlan = 'paid')), /freeAlt/);
});
test("(e) minPlan 'free'인데 paidOnly만 있고 freeAlt가 공백", () => {
  hasError(
    errorsOf((l) => {
      const p = l.byLevel.beginner.practice;
      p.byAi.claude.paidOnly = true;
      p.freeAlt = '   ';
    }),
    /freeAlt/,
  );
});
test('(e) 존재하지 않는 아이콘 이름', () => {
  hasError(errorsOf((l) => (l.diagram.nodes[0].icon = 'no-such-icon-xyz')), /no-such-icon-xyz/);
  // iconNames를 넘기지 않으면 존재 검사는 하지 않는다
  const l = goodLesson();
  l.diagram.nodes[0].icon = 'no-such-icon-xyz';
  assert.deepEqual(validateLesson(l, GLOSSARY), []);
});
test('(e) advanced selfCheck 없음', () => {
  hasError(errorsOf((l) => delete l.byLevel.advanced.practice.selfCheck), /selfCheck/);
});
test('(e) practice.check 공백', () => {
  hasError(errorsOf((l) => (l.byLevel.beginner.practice.check = '  ')), /check/);
});
test("(e) id '2-1'인데 module 1", () => {
  hasError(errorsOf((l) => (l.id = '2-1')), /module/);
});
test('(e) byAi.none.via 없음', () => {
  hasError(errorsOf((l) => delete l.byLevel.beginner.practice.byAi.none.via), /none\.via/);
});
test("(e) byAi.none.via가 'none' 같은 잘못된 값", () => {
  hasError(errorsOf((l) => (l.byLevel.beginner.practice.byAi.none.via = 'none')), /none\.via/);
});
test("(e) via 'chatgpt' + byAi.chatgpt.paidOnly인데 byAi.none.paidOnly 없음", () => {
  hasError(
    errorsOf((l) => {
      const p = l.byLevel.beginner.practice;
      p.byAi.none.via = 'chatgpt';
      p.byAi.chatgpt.paidOnly = true;
      p.freeAlt = '개념만 따라 하기';
    }),
    /none\.paidOnly/,
  );
});
test('none이 아닌 블록에 via가 있으면 오류', () => {
  hasError(errorsOf((l) => (l.byLevel.beginner.practice.byAi.claude.via = 'gemini')), /byAi\.claude\.via/);
});
test("'정답 없음' 보기 금지, summary 3줄, 보기 5개", () => {
  hasError(errorsOf((l) => (l.byLevel.beginner.quiz[1].choices[0] = '정답 없음')), /정답 없음/);
  hasError(errorsOf((l) => l.summary.pop()), /summary/);
  hasError(errorsOf((l) => (l.byLevel.beginner.quiz[1].choices = ['1', '2', '3', '4', '5'])), /보기/);
});
test('diagram 형식 오류', () => {
  hasError(errorsOf((l) => (l.diagram.kind = 'pie')), /diagram\.kind/);
  hasError(errorsOf((l) => (l.diagram.caption = '')), /caption/);
  hasError(errorsOf((l) => (l.diagram.nodes = [])), /nodes/);
  hasError(errorsOf((l) => (l.diagram.nodes[0].col = 'a')), /col/);
});
test('updates 형식 오류', () => {
  hasError(errorsOf((l) => (l.updates = [{ date: '2026-1-1', level: 'minor', note: 'x' }])), /date/);
});
test('updates: major는 summary 1~3줄 필수, 다른 등급은 summary를 쓰지 않음', () => {
  const ok = (u) => assert.deepEqual(errorsOf((l) => (l.updates = [u])), []);
  ok({ date: '2026-12-03', level: 'major', note: '가짜 중요 변경', summary: ['한 줄'] });
  ok({ date: '2026-12-03', level: 'major', note: '가짜 중요 변경', summary: ['첫 줄', '둘째 줄', '셋째 줄'] });
  ok({ date: '2026-12-03', level: 'added', note: '가짜 추가' });
  const bad = (u) => hasError(errorsOf((l) => (l.updates = [u])), /summary/);
  bad({ date: '2026-12-03', level: 'major', note: '요약 없음' });
  bad({ date: '2026-12-03', level: 'major', note: '빈 배열', summary: [] });
  bad({ date: '2026-12-03', level: 'major', note: '4줄', summary: ['1', '2', '3', '4'] });
  bad({ date: '2026-12-03', level: 'major', note: '빈 줄', summary: ['첫 줄', '  '] });
  bad({ date: '2026-12-03', level: 'major', note: '문자열', summary: '한 줄' });
  bad({ date: '2026-12-03', level: 'minor', note: '사소한데 요약', summary: ['x'] });
});

// ---------- (f) 예외 없음 ----------
test('(f) null·문자열·숫자·배열·quiz가 객체인 레슨에도 예외 없이 오류 배열', () => {
  for (const x of [null, undefined, '레슨', 42, [], {}]) {
    const errs = validateLesson(x, GLOSSARY, ICONS);
    assert.ok(Array.isArray(errs) && errs.length > 0, JSON.stringify(x));
  }
  const weird = goodLesson();
  weird.byLevel.beginner.quiz = { kind: 'situation' };
  weird.byLevel.advanced.practice = 'x';
  weird.byLevel.intermediate.practice.byAi = [1, 2];
  weird.byLevel.beginner0 = null;
  weird.diagram.nodes = [null, 3];
  weird.terms = 'server';
  weird.summary = { a: 1 };
  const errs = validateLesson(weird, GLOSSARY, ICONS);
  assert.ok(Array.isArray(errs) && errs.length > 0);
  hasError(errs, /quiz/);
});
