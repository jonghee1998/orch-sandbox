// 실제 레슨 파일(content/lessons/**/*.json) 전부를 검사한다. 이후 모듈 레슨에도 그대로 쓰인다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, basename, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AI_IDS, LEVELS, validateLesson } from '../lib/curriculum.ts';
import { glossaryIds } from '../lib/glossary.ts';
import { loadIconNames } from './helpers/icons.mjs';
import { bareV2, goodV2 } from './helpers/lesson-v2.mjs';

/** 이번까지 꼭 있어야 하는 레슨 id */
const REQUIRED_LESSON_IDS = ['1-1', '1-2', '1-3', '2-1', '2-2', '2-3', '3-1', '3-2', '3-3', '3-4', '3-5', '4-1', '4-2', '4-3', '4-4', '4-5', '4-6', '5-1', '5-2', '5-3', '5-4', '5-5', '5-6', '5-7', '5-8', '5-9', '5-10', '5-11', '5-12', '6-1', '6-2', '6-3', '6-4', '6-5', '6-6'];

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const LESSON_DIR = join(ROOT, 'content', 'lessons');
const GLOSSARY = glossaryIds(JSON.parse(readFileSync(join(ROOT, 'content', 'glossary.json'), 'utf8')));
const ICONS = loadIconNames();

function listJson(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...listJson(p));
    else if (e.isFile() && e.name.endsWith('.json')) out.push(p);
  }
  return out.sort();
}

const LESSONS = listJson(LESSON_DIR).map((path) => ({
  path,
  rel: relative(ROOT, path),
  folder: basename(dirname(path)),
  data: JSON.parse(readFileSync(path, 'utf8')),
}));

const isFilled = (x) => typeof x === 'string' && x.trim().length > 0;

test('레슨 파일이 하나 이상 있다', () => {
  assert.ok(LESSONS.length > 0, 'content/lessons 아래에 레슨 JSON이 없습니다');
});

test('모든 레슨이 validateLesson(용어사전·아이콘 포함)을 오류 0건으로 통과한다', () => {
  const errs = LESSONS.flatMap((l) => validateLesson(l.data, GLOSSARY, ICONS).map((e) => `${l.rel}: ${e}`));
  assert.deepEqual(errs, []);
});

test('레슨 id는 전체에서 유일하다', () => {
  const seen = new Map();
  for (const l of LESSONS) {
    const prev = seen.get(l.data.id);
    assert.ok(!prev, `id '${l.data.id}' 중복: ${prev} / ${l.rel}`);
    seen.set(l.data.id, l.rel);
  }
});

test('폴더 번호 = module, 파일명 = <id>.json', () => {
  for (const l of LESSONS) {
    assert.equal(l.folder, String(l.data.module), `${l.rel}: 폴더 '${l.folder}' ≠ module ${l.data.module}`);
    assert.equal(basename(l.path), `${l.data.id}.json`, `${l.rel}: 파일명이 '${l.data.id}.json'이 아닙니다`);
  }
});

test('필수 레슨이 모두 있다', () => {
  const ids = new Set(LESSONS.map((l) => l.data.id));
  for (const id of REQUIRED_LESSON_IDS) assert.ok(ids.has(id), `필수 레슨 '${id}'가 없습니다`);
});

/** 옛 형식 레슨(format 없음). 새 형식(format 2)은 도식·AI별 블록이 선택이라 아래 두 검사에서 빠지고 tests/lesson-v2.test.mjs가 봐요. */
const LEGACY_REAL = LESSONS.filter((l) => l.data.format === undefined);
// 1~10장을 모두 형식 3으로 옮겨 실제 옛 형식 레슨이 없어졌어요. 옛 형식 화면·검사 경로는 옮기기 전 10-1을 떠 둔 픽스처로 봐요.
const LEGACY_FIXTURE_REL = 'tests/fixtures/legacy-lesson-10-1.json';
const LEGACY = [
  ...LEGACY_REAL,
  { path: join(ROOT, LEGACY_FIXTURE_REL), rel: LEGACY_FIXTURE_REL, data: JSON.parse(readFileSync(join(ROOT, LEGACY_FIXTURE_REL), 'utf8')) },
];

test('실제 레슨은 모두 형식 3이라 옛 형식 레슨이 없다(옛 형식 경로는 픽스처로 검사)', () => {
  assert.deepEqual(LEGACY_REAL.map((l) => l.rel), []);
  assert.equal(LEGACY.at(-1).data.format, undefined);
});

test('옛 형식 레슨에는 도식(diagram)이 있고 노드가 2개 이상이다', () => {
  for (const l of LEGACY) {
    const d = l.data.diagram;
    assert.ok(d && typeof d === 'object', `${l.rel}: diagram이 없습니다`);
    assert.ok(Array.isArray(d.nodes) && d.nodes.length >= 2, `${l.rel}: diagram.nodes가 2개 미만입니다`);
  }
});

/** 네 수준 × 네 AI의 steps·prompt 빈 값 목록(어느 레슨·수준·AI인지 적음) */
function practiceProblems(data, label) {
  const problems = [];
  for (const lv of LEVELS) {
    const byAi = data.byLevel?.[lv]?.practice?.byAi;
    for (const ai of AI_IDS) {
      const where = `${data.id ?? label} · ${lv} · ${ai}`;
      const b = byAi?.[ai];
      if (!b) {
        problems.push(`${where}: AI 블록 없음`);
        continue;
      }
      if (!Array.isArray(b.steps) || b.steps.length === 0) problems.push(`${where}: steps가 비어 있음`);
      else
        b.steps.forEach((s, i) => {
          if (!isFilled(s)) problems.push(`${where}: steps[${i}]가 비어 있음`);
        });
      if (!isFilled(b.prompt)) problems.push(`${where}: prompt가 비어 있음`);
    }
  }
  return problems;
}

test('옛 형식 레슨의 네 수준 × 네 AI에 steps(1개 이상, 공백 아님)와 prompt(공백 아님)가 있다', () => {
  assert.deepEqual(LEGACY.flatMap((l) => practiceProblems(l.data, l.rel)), []);
});

/** 새 형식 실습 계약: 공통 steps(1개 이상)·check는 한 번, prompt는 있으면 공백 아님, AI별 블록은 차이만(prompt·check·공통 단계 복사 없음) */
function practiceV2Problems(data, label) {
  const problems = [];
  for (const lv of LEVELS) {
    const p = data.byLevel?.[lv]?.practice ?? {};
    const where = `${data.id ?? label} · ${lv}`;
    if (!Array.isArray(p.steps) || p.steps.length === 0 || !p.steps.every(isFilled)) problems.push(`${where}: 공통 steps가 비어 있음`);
    if (p.prompt !== undefined && !isFilled(p.prompt)) problems.push(`${where}: prompt가 비어 있음`);
    if (!isFilled(p.check)) problems.push(`${where}: check가 비어 있음`);
    for (const [ai, b] of Object.entries(p.byAi ?? {})) {
      if ('prompt' in b || 'check' in b) problems.push(`${where} · ${ai}: 공통 prompt·check를 AI 블록에 다시 씀`);
      for (const st of b.steps ?? []) if ((p.steps ?? []).includes(st)) problems.push(`${where} · ${ai}: 공통 단계를 복사함`);
    }
  }
  return problems;
}

test('새 형식 레슨(실제 + 도식·AI별 블록 없는 픽스처)은 공통 실습을 한 번만 쓰고 AI 블록에는 차이만 둔다', () => {
  const v2 = [...LESSONS.filter((l) => l.data.format === 2).map((l) => l.data), goodV2(), bareV2()];
  assert.deepEqual(v2.flatMap((d) => practiceV2Problems(d, d.id)), []);
  for (const d of [goodV2(), bareV2()]) assert.deepEqual(validateLesson(d, new Set(['server']), ICONS), [], d.id);
  // 가짜 변형: 공통 단계를 AI 블록에 복사하면 잡아요
  const dup = goodV2();
  dup.byLevel.beginner.practice.byAi.claude = { steps: [dup.byLevel.beginner.practice.steps[0]] };
  assert.deepEqual(practiceV2Problems(dup, 'x'), [`${dup.id} · beginner · claude: 공통 단계를 복사함`]);
});

test('빈 steps·prompt가 있으면 어느 레슨·수준·AI인지 알려 준다(가짜 변형)', () => {
  const l = structuredClone(LEGACY[0].data);
  l.byLevel.beginner.practice.byAi.gemini.steps = ['  '];
  l.byLevel.intermediate.practice.byAi.claude.steps = [];
  l.byLevel.advanced.practice.byAi.none.prompt = '';
  delete l.byLevel.beginner0.practice.byAi.chatgpt.prompt;
  assert.deepEqual(practiceProblems(l, 'x'), [
    `${l.id} · beginner0 · chatgpt: prompt가 비어 있음`,
    `${l.id} · beginner · gemini: steps[0]가 비어 있음`,
    `${l.id} · intermediate · claude: steps가 비어 있음`,
    `${l.id} · advanced · none: prompt가 비어 있음`,
  ]);
});

// 2장은 기초 장이라 짧게 다시 썼어요(실습은 2-2에만). 2-3은 본문의 번호 단계로 출처를 직접 확인하게 해요.
test('2-3(환각) 레슨은 형식 3이고, 본문 번호 단계에서 출처를 직접 열어 확인하게 한다(실습·예시 자료 칸 없음)', () => {
  const l = LESSONS.find((x) => x.data.id === '2-3');
  assert.ok(l, "레슨 '2-3'이 없습니다");
  assert.equal(l.data.format, 3);
  assert.equal(l.data.practice, undefined);
  const steps = l.data.sections.flatMap((s) => s.paragraphs.filter((b) => b.type === 'steps'));
  assert.equal(steps.length, 1);
  assert.match(steps[0].items.join(' '), /출처/);
  assert.match(steps[0].items.join(' '), /링크를 열거나/);
});

test('3장(3-1~3-5)은 형식 3이고, 3-1 실습은 나쁜 요청과 좋은 요청을 함께 보내 비교한다', () => {
  for (const id of ['3-1', '3-2', '3-3', '3-4', '3-5']) {
    const l = LESSONS.find((x) => x.data.id === id);
    assert.ok(l, `레슨 '${id}'가 없습니다`);
    assert.equal(l.data.format, 3, id);
  }
  const p = LESSONS.find((x) => x.data.id === '3-1').data.practice;
  assert.ok(p.prompt.includes('나쁜') && p.prompt.includes('좋은'), '3-1 프롬프트에 나쁜 요청·좋은 요청');
});

test('3-1·3-2·3-3 실습은 일반 대화만 쓰므로 무료로 된다(minPlan free, AI별 차이 블록 없음)', () => {
  for (const id of ['3-1', '3-2', '3-3']) {
    const p = LESSONS.find((x) => x.data.id === id).data.practice;
    assert.ok(p, `${id}: 실습 있음`);
    assert.equal(p.minPlan, 'free', `${id}: minPlan이 free가 아닙니다`);
    assert.equal(p.byAi, undefined, `${id}: AI마다 다른 점이 없어 차이 블록 없음`);
  }
});


test('2·3모듈 레슨의 학습자용 문장은 해요체다(합니다·습니다·입니다 어미 없음)', () => {
  const BAD = /(합니다|습니다|입니다|됩니다)[.?!\s]*$/;
  const found = [];
  const walk = (x, path) => {
    if (typeof x === 'string') {
      for (const sentence of x.split(/(?<=[.?!])\s+|\n/)) if (BAD.test(sentence.trim())) found.push(`${path}: ${sentence.trim()}`);
    } else if (Array.isArray(x)) x.forEach((v, i) => walk(v, `${path}[${i}]`));
    else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) walk(v, `${path}.${k}`);
  };
  for (const l of LESSONS.filter((x) => x.data.module === 2 || x.data.module === 3)) walk(l.data, l.data.id);
  assert.deepEqual(found, []);
});

test('3-3(긴 자료) 실습은 예시 자료 칸 없이 프롬프트 안에 짧은 지어낸 메모를 쓴다', () => {
  const p = LESSONS.find((x) => x.data.id === '3-3').data.practice;
  assert.equal(p.material, undefined);
  assert.equal(p.common, undefined);
  assert.match(p.prompt, /\[지어낸 회의 메모\]/);
  assert.match(p.prompt, /근거/);
});

/** 형식 3 실습에서 paidOnly 차이 블록인데 note·steps에 TODO(확인 필요)가 없는 곳 목록 */
function paidOnlyWithoutTodo(data) {
  const out = [];
  for (const ai of AI_IDS) {
    const b = data.practice?.byAi?.[ai];
    if (b?.paidOnly === true && ![b.note ?? '', ...(b.steps ?? [])].some((s) => s.includes('TODO(확인 필요)'))) out.push(`${data.id} · ${ai}`);
  }
  return out;
}

test('3-4(메모리·프로젝트)는 AI별 이름·위치를 차이 블록에 두고, paidOnly 블록에는 TODO(확인 필요)와 무료 대안이 있다', () => {
  const l = LESSONS.find((x) => x.data.id === '3-4').data;
  const p = l.practice;
  assert.deepEqual(Object.keys(p.byAi).sort(), ['chatgpt', 'claude', 'gemini']);
  assert.match(p.byAi.chatgpt.note, /프로젝트/);
  assert.match(p.byAi.claude.note, /프로젝트/);
  assert.match(p.byAi.gemini.note, /Gem/);
  assert.deepEqual(paidOnlyWithoutTodo(l), []);
  assert.ok(isFilled(p.freeAlt), '3-4: paidOnly 블록이 있는데 freeAlt가 없습니다');
  // 본문(소제목)에는 AI별 기능 이름을 쓰지 않아요(차이는 실습 블록에만).
  assert.doesNotMatch(JSON.stringify(l.sections), /ChatGPT|Claude|Gemini|Gem\b/);
});

test('paidOnly 블록에 TODO가 없으면 어느 레슨·AI인지 알려 준다(가짜 변형)', () => {
  const l = structuredClone(LESSONS.find((x) => x.data.id === '3-4').data);
  l.practice.byAi.claude = { paidOnly: true, note: '설정을 열어요.' };
  assert.deepEqual(paidOnlyWithoutTodo(l), ['3-4 · claude']);
});

test('3-5(사용량)는 개념 레슨이라 실습이 없다', () => {
  assert.equal(LESSONS.find((x) => x.data.id === '3-5').data.practice, undefined);
});
