// 9장 레슨(9-1~9-4, 자동화·멀티 에이전트) 검사.
// - 네 레슨 모두 형식 3 스키마·분량·금지 표현·구조(연속 문단·비문단 요소) 검사와 본문 v3 문단 규칙(경고 0)을 통과해요.
// - 구독 하나로 되는 방법(서브에이전트·새 대화 검수)이 먼저, 여러 AI를 섞는 오케스트레이터는 9-3 '조금 더'에만 있어요.
// - 사례(이 사이트를 만드는 방식)는 실명·실데이터 없이, 지어낸 모델·요금제 이름 없이 써요.
// - 2026-12-06 '핵심+장단점+따라 하기'(6~9장 구성): 레슨마다 장단점(proscons, 드는 것 cost에 요금·토큰·대기 시간·보안),
//   네 레슨 모두 실습 칸 안 따라 하기(practice.walkthrough, 무료 경로), AI·요금제 차이는 byAi·paidOnly·freeAlt로,
//   AI 제품 이름은 실습의 '내 AI 기준'(byAi)에만, 확실하지 않은 메뉴·요금제는 TODO(확인 필요) + 공식 안내. 체크는 판단이 필요한 2문제.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LessonV3View, walkthroughView } from '../app/learn/[lesson]/LessonV3View.ts';
import { LEVELS, isLessonV3, validateLesson } from '../lib/curriculum.ts';
import { glossaryIds } from '../lib/glossary.ts';
import { lessonStyleProblems, v3BodyWarnings, v3StructureProblems } from '../lib/lesson-style.ts';
import { v3Sections } from '../lib/lesson-view.ts';
import { loadIconNames } from './helpers/icons.mjs';
import { assertDiagramDetail } from './helpers/diagram-detail.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const lessonOf = (id) => JSON.parse(read(`content/lessons/9/${id}.json`));
const IDS = ['9-1', '9-2', '9-3', '9-4'];
const CH9 = IDS.map(lessonOf);
const GLOSSARY = JSON.parse(read('content/glossary.json'));
const GLOSSARY_IDS = glossaryIds(GLOSSARY);
const ICONS = loadIconNames();
const NON_PARAGRAPH = ['list', 'steps', 'table', 'callout', 'pair', 'flow', 'proscons', 'walkthrough'];
const blocksOf = (l, type) => l.sections.flatMap((s) => s.paragraphs.filter((b) => typeof b === 'object' && b.type === type));
/** 학습자에게 보이는 레슨 글(변경 기록 updates는 빼요) */
const bodyText = (l) => JSON.stringify({ ...l, updates: undefined });
/** byAi(내 AI 기준 안내)를 뺀 글: AI 제품 이름은 byAi에만 써요 */
const textWithoutByAi = (l) => JSON.stringify({ ...l, updates: undefined, practice: l.practice && { ...l.practice, byAi: undefined } });
const beginner = (id) => JSON.stringify(v3Sections(lessonOf(id), 'beginner').map((x) => x.section));

test('9장 네 레슨은 형식 3이고 스키마·분량·금지 표현·구조 검사를 통과한다(id·순서 그대로)', () => {
  assert.deepEqual(
    CH9.map((l) => [l.id, l.module]),
    IDS.map((id) => [id, 9]),
  );
  for (const l of CH9) {
    assert.equal(l.format, 3, l.id);
    assert.ok(isLessonV3(l), l.id);
    assert.deepEqual(validateLesson(l, GLOSSARY_IDS, ICONS), [], l.id);
    assert.deepEqual(lessonStyleProblems(l), [], l.id);
    assert.deepEqual(v3StructureProblems(l), [], l.id);
    for (const key of ['summary', 'byLevel', 'diagram']) assert.equal(l[key], undefined, `${l.id}: ${key} 없음`);
  }
});

test('9장은 본문 v3 문단 규칙(소제목 문단·강조 120자 이하, 2문장까지)을 지킨다', () => {
  for (const l of CH9) assert.deepEqual(v3BodyWarnings(l), [], l.id);
});

test('9장은 줄글만 잇지 않는다: 레슨마다 목록·단계·표·강조·두 칸 비교·장단점 중 두 종류 이상', () => {
  for (const l of CH9) {
    const kinds = new Set(
      l.sections.flatMap((s) => s.paragraphs.filter((b) => typeof b === 'object' && NON_PARAGRAPH.includes(b.type)).map((b) => b.type)),
    );
    assert.ok(kinds.size >= 2, `${l.id}: 문단 외 요소 종류 ${[...kinds].join(',')}`);
  }
  // 예약 지시문의 네 가지(9-1), 맡기는 글의 네 가지(9-2)는 점 목록
  for (const id of ['9-1', '9-2']) {
    const heads = blocksOf(lessonOf(id), 'list')[0].items.map((it) => it.head);
    assert.equal(heads.length, 4, id);
    assert.ok(heads.includes('할 일') && heads.includes('자료'), `${id}: ${heads.join(',')}`);
  }
  // 예약에 맞는 일·안 맞는 일(9-1)은 두 칸 비교
  const fit = blocksOf(lessonOf('9-1'), 'pair')[0];
  assert.equal(fit.right.label, '예약에 맞아요');
  // 맡기는 정도의 세 단계(9-4)는 표
  assert.deepEqual(
    blocksOf(lessonOf('9-4'), 'table')[0].rows.map((r) => r[0]),
    ['전부 직접', '초안은 AI, 내보내기는 사람', '전부 자동'],
  );
  // 검수를 맡기는 순서(9-3)는 번호 단계, 첫 단계는 기억을 쓰지 않는 새 대화
  const steps = blocksOf(lessonOf('9-3'), 'steps');
  assert.equal(steps.length, 1);
  assert.match(steps[0].items[0], /기억을 쓰지 않는 새 대화/);
});

test('도식은 흐름이 있는 9-2(일을 떼어 맡기기)·9-3(단계)에만 있고, 모든 수준에 보인다', () => {
  for (const id of ['9-2', '9-3']) {
    const s = lessonOf(id).sections.find((x) => x.diagram);
    assert.ok(s, `${id}: 도식 있는 소제목`);
    assert.equal(s.levels, undefined, `${id}: 도식은 모든 수준에 보여요`);
    assert.equal(s.diagram.kind, 'flow', id);
    assert.ok(s.diagram.nodes.length <= 5, `${id}: 노드 5개 이하(모바일)`);
    assert.ok(s.paragraphs.some((b) => b.type === 'diagram'), `${id}: 도식 자리 블록`);
  }
  const labels = lessonOf('9-2').sections.find((x) => x.diagram).diagram.nodes.map((n) => n.label);
  assert.ok(labels.indexOf('메인 에이전트') < labels.indexOf('서브에이전트'), labels.join(' → '));
  for (const id of ['9-1', '9-4']) assert.equal(lessonOf(id).sections.filter((y) => y.diagram).length, 0, id);
});

test('구독 하나로 되는 방법이 먼저: 오케스트레이터는 9-3 조금 더(보통·숙련자)에만 나온다', () => {
  for (const l of CH9) {
    for (const s of l.sections) {
      if (!JSON.stringify(s).includes('오케스트레이터')) continue;
      assert.equal(l.id, '9-3', `${l.id}: 오케스트레이터는 9-3에만`);
      assert.deepEqual(s.levels, ['intermediate', 'advanced'], '오케스트레이터는 조금 더 소제목');
    }
  }
  const more = lessonOf('9-3').sections.find((s) => s.levels);
  assert.match(more.title, /오케스트레이터/);
  assert.ok(more.paragraphs.some((b) => b.type === 'callout' && b.tone === 'caution' && b.text.includes('서브에이전트')), '먼저 한 구독 안에서');
  const b3 = beginner('9-3');
  assert.match(b3, /새 대화/);
  assert.doesNotMatch(b3, /오케스트레이터/);
});

test('9장 장단점: 레슨마다 초보에게 보이는 proscons 하나, 드는 것(cost)에 요금·토큰·대기 시간·보안, 숫자를 지어내지 않는다', () => {
  for (const l of CH9) {
    const pcs = blocksOf(l, 'proscons');
    assert.equal(pcs.length, 1, `${l.id}: 장단점 하나`);
    const seen = v3Sections(l, 'beginner').flatMap(({ section }) => section.paragraphs);
    assert.ok(seen.includes(pcs[0]), `${l.id}: 초보에게도 보이는 소제목에`);
    assert.deepEqual(
      pcs[0].cost.map((c) => c.label),
      ['요금', '토큰', '대기 시간', '보안'],
      `${l.id}: 드는 것 네 칸`,
    );
    for (const c of pcs[0].cost) {
      // 요금·한도·속도 숫자는 지어내지 않아요. 요금은 공식 안내를 보라고 써요.
      assert.doesNotMatch(c.value, /\d/, `${l.id} ${c.label}: 숫자 없음`);
      if (c.label === '요금') assert.match(c.value, /공식 안내/, `${l.id}: 요금은 공식 안내`);
    }
    assert.ok(renderToStaticMarkup(h(LessonV3View, { lesson: l, level: 'beginner' })).includes('v3-pc'), `${l.id}: 장단점 칸이 그려져요`);
  }
  const consText = (id) => blocksOf(lessonOf(id), 'proscons')[0].cons.map((c) => c.title + c.body).join(' ');
  // 9-1: 돌 때마다 사용량, 내가 없을 때 연결된 곳을 읽음(권한)
  assert.match(consText('9-1'), /사용량/);
  assert.match(consText('9-1'), /권한/);
  // 9-2: 나눠도 전체 토큰은 늘 수 있음, 메인과 같은 권한
  assert.match(consText('9-2'), /토큰은 오히려 늘/);
  assert.match(consText('9-2'), /권한/);
  // 9-3: 검수 한 번만큼 토큰·시간, 자료가 한 번 더 AI로 감
  assert.match(consText('9-3'), /토큰/);
  assert.match(consText('9-3'), /한 번 더 AI로/);
  // 9-4: 틀려도 멈추지 않음, 보내기 권한
  assert.match(consText('9-4'), /멈추지 않아요/);
  assert.match(consText('9-4'), /권한/);
});

test('9장 따라 하기: 네 레슨 모두 실습 칸 안 walkthrough, 단계마다 성공 모습, 막히는 단계에 막히면, 두루뭉술한 안내 없음', () => {
  for (const l of CH9) {
    const p = l.practice;
    assert.ok(p, `${l.id}: 실습 있음`);
    assert.ok(p.steps.length >= 2 && p.steps.length <= 3, l.id);
    assert.ok(p.prompt.trim() && p.check.trim(), l.id);
    assert.equal(p.minPlan, 'free', `${l.id}: 무료로 되는 경로가 기본`);
    const w = p.walkthrough;
    assert.ok(w, `${l.id}: 따라 하기`);
    assert.ok(w.goal && w.done && w.need.length >= 1, l.id);
    assert.ok(w.steps.length >= 4, `${l.id}: 단계 ${w.steps.length}개`);
    assert.ok(w.steps.every((s) => s.see), `${l.id}: 단계마다 '이렇게 보이면 성공'`);
    assert.ok(w.steps.some((s) => s.ifStuck), `${l.id}: '막히면'이 있는 단계`);
    assert.ok(w.need.some((n) => /무료 요금제로 돼요/.test(n)), `${l.id}: 준비물에 무료로 된다는 안내`);
    assert.doesNotMatch(JSON.stringify(w), /설정해 보세요|적당히|알아서/, l.id);
    assert.ok(renderToStaticMarkup(walkthroughView(w)).includes('v3-wt'), l.id);
  }
  // 9-1: 새 대화 두 번(자료 있음·없음)으로 예약 리허설
  const w1 = JSON.stringify(lessonOf('9-1').practice.walkthrough);
  assert.match(w1, /자료 없이 지시문만/);
  assert.match(w1, /예약용/);
  // 9-3: 기준 없는 검수와 기준을 준 검수를 견줘요
  assert.match(JSON.stringify(lessonOf('9-3').practice.walkthrough), /됨·안 됨/);
});

test('9장 AI·요금제 차이: 9-1~9-3만 byAi, 제품 이름은 byAi에만, 확실하지 않은 것은 TODO(확인 필요) + 공식 안내, 유료는 무료 대안', () => {
  for (const id of ['9-1', '9-2', '9-3']) {
    const p = lessonOf(id).practice;
    assert.deepEqual(Object.keys(p.byAi).sort(), ['chatgpt', 'claude', 'gemini'], id);
    for (const [ai, b] of Object.entries(p.byAi)) {
      assert.match(b.note, /TODO\(확인 필요\)/, `${id} ${ai}: 확인 필요 표시`);
      assert.match(b.note, /공식 (도움말|안내)에서 확인해요/, `${id} ${ai}: 공식 안내 문구`);
    }
    if (Object.values(p.byAi).some((b) => b.paidOnly)) assert.ok(p.freeAlt?.trim(), `${id}: 유료 블록이 있으면 무료 대안`);
  }
  // 예약(9-1)·서브에이전트(9-2)의 무료 대안: 캘린더 알림, 새 대화 두 개
  assert.match(lessonOf('9-1').practice.freeAlt, /캘린더/);
  assert.match(lessonOf('9-2').practice.freeAlt, /새 대화 두 개/);
  assert.equal(lessonOf('9-4').practice.byAi, undefined, '9-4는 AI마다 다른 점이 없어요');
  for (const l of CH9)
    assert.doesNotMatch(textWithoutByAi(l), /ChatGPT|Claude|Gemini|Codex|GPT-\d|Opus|Sonnet|Haiku|Flash|Pro\b|Plus\b/, `${l.id}: 제품 이름은 byAi에만`);
});

test('9장 수준별 차이: 소제목 수준마다 2~4개, 왕초보만 용어 풀이, 보통·숙련자만 조금 더 소제목 하나', () => {
  for (const l of CH9) {
    const n = Object.fromEntries(LEVELS.map((lv) => [lv, v3Sections(l, lv).length]));
    for (const lv of LEVELS) assert.ok(n[lv] >= 2 && n[lv] <= 4, `${l.id} ${lv}: 소제목 ${n[lv]}개`);
    assert.equal(n.beginner0, n.beginner, l.id);
    assert.equal(n.intermediate, n.beginner + 1, l.id);
    assert.equal(n.advanced, n.intermediate, l.id);
    const more = l.sections.filter((s) => s.levels);
    assert.equal(more.length, 1, `${l.id}: 조금 더 소제목 하나`);
    assert.deepEqual(more[0].levels, ['intermediate', 'advanced'], l.id);
    assert.match(more[0].title, /^조금 더: /, l.id);
    assert.ok(v3Sections(l, 'beginner0').some((s) => s.section.terms?.length), `${l.id}: 왕초보 용어 풀이 있음`);
    for (const lv of LEVELS) {
      const html = renderToStaticMarkup(h(LessonV3View, { lesson: l, level: lv }));
      assert.equal(html.includes('v3-terms'), lv === 'beginner0', `${l.id} ${lv}: 용어 풀이는 왕초보만`);
    }
  }
});

test('9장 용어: 용어 풀이의 낱말은 용어사전에 있고 레슨 terms에도 있다, 9장 용어는 9모듈', () => {
  const byWord = new Map(GLOSSARY.map((t) => [t.word, t]));
  for (const l of CH9) {
    for (const s of l.sections)
      for (const t of s.terms ?? []) {
        const g = byWord.get(t.word);
        assert.ok(g, `${l.id}: 용어사전에 '${t.word}' 없음`);
        assert.ok(l.terms.includes(g.id), `${l.id}: terms에 '${g.id}' 없음`);
      }
  }
  for (const id of ['scheduled-run', 'run-log', 'automation', 'human-check', 'subagent', 'independent-review', 'ci', 'orchestrator'])
    assert.equal(GLOSSARY.find((t) => t.id === id)?.module, 9, id);
});

test('9장 체크: 판단이 필요한 2문제(상황 판단 포함), 보기 3개, 해설에 그럴듯한 오답이 왜 틀렸는지까지', () => {
  for (const l of CH9) {
    assert.equal(l.quiz.length, 2, `${l.id}: 체크 ${l.quiz.length}문제`);
    assert.ok(l.quiz.some((q) => q.kind === 'situation'), l.id);
    for (const q of l.quiz) {
      assert.equal(q.choices.length, 3, `${l.id} ${q.q}`);
      assert.ok(q.why.length >= 80, `${l.id} ${q.q}: 해설에 오답 이유까지`);
      assert.match(q.why, /그럴듯하지만/, `${l.id} ${q.q}: 그럴듯한 오답이 왜 틀렸는지`);
    }
  }
  // 자주 하는 실수는 2~3개
  for (const l of CH9) assert.ok(l.mistakes.length >= 2 && l.mistakes.length <= 3, l.id);
});

test('9장 다듬기: 처음 듣는 사람 기준으로 앞 장(3장·5-8·6-5·6-6·7-2)을 가리키며 잇는다', () => {
  const b1 = beginner('9-1');
  assert.match(b1, /3장에서 본 프롬프트/);
  assert.match(b1, /Actions\(5-8\)/);
  const recall = blocksOf(lessonOf('9-2'), 'table')[0];
  assert.deepEqual(recall.rows.map((r) => [r[0], r[2]]), [['에이전트', '6-4'], ['코딩 에이전트', '7-1'], ['컨텍스트 창', '2장']]);
  assert.match(beginner('9-2'), /6-5에서 본 하네스/);
  const b3 = beginner('9-3');
  assert.match(b3, /7-2에서 코딩 에이전트/);
  assert.deepEqual(blocksOf(lessonOf('9-3'), 'list')[0].items.map((it) => it.head), ['계획', '구현', '검수']);
  assert.match(b3, /PR을 올리면/);
  assert.match(beginner('9-4'), /6-6에서[^"]*승인 요청[^"]*7-2에서 PR/);
  for (const id of ['approval-prompt', 'pull-request']) assert.ok(lessonOf('9-4').terms.includes(id), id);
});

test('9장 updates: 진도 유지. 형식 3 개편 major 그대로, 9-1~9-3은 다듬기 major 뒤 minor, 9-4는 장단점·실습 major', () => {
  for (const l of CH9) {
    const v3 = (l.updates ?? []).filter((u) => u.level === 'major' && u.note.includes('형식 3 개편(진도 유지)'));
    assert.equal(v3.length, 1, l.id);
    assert.equal(v3[0].date, '2026-12-05', l.id);
    assert.ok(v3[0].summary.some((s) => s.includes('끝낸 진도는 그대로예요')), l.id);
  }
  for (const id of ['9-1', '9-2', '9-3']) {
    const ups = lessonOf(id).updates.filter((u) => u.date === '2026-12-06');
    assert.deepEqual(ups.map((u) => u.level), ['major', 'minor'], id);
    assert.ok(ups[0].summary.some((s) => s.includes('끝낸 진도는 그대로예요')), id);
    assert.match(ups[1].note, /좋은 점·조심할 점/, id);
    assert.match(ups[1].note, /따라 하기/, id);
  }
  const last = lessonOf('9-4').updates.at(-1);
  assert.equal(last.level, 'major');
  assert.equal(last.date, '2026-12-06');
  assert.match(last.note, /진도 유지/);
  assert.ok(last.summary.some((s) => s.includes('끝낸 진도는 그대로예요')));
});

test('9장은 해요체이고, 지어낸 모델 이름·실데이터를 쓰지 않는다', () => {
  for (const l of CH9) {
    const text = bodyText(l);
    assert.doesNotMatch(text, /(합니다|습니다|입니다|됩니다)[.?]/, `${l.id}: 해요체`);
    assert.doesNotMatch(text, /GPT-\d|Opus|Sonnet|Haiku|Flash/, `${l.id}: 모델 이름`);
    assert.doesNotMatch(text, /ai-orchestrator|github\.com|github\.io/i, `${l.id}: 사례는 실명 없이`);
    assert.doesNotMatch(text, /\d{2,3}-\d{3,4}-\d{4}|@[a-z0-9-]+\.[a-z]|https?:\/\//i, `${l.id}: 연락처·실제 주소`);
  }
});

// 도식 칸을 누르면 보이는 설명(detail): 레슨 본문을 읽고 칸마다 한 단계 자세한 장면을 적었어요.
test('9-2·9-3: 이 레슨 도식은 detail 칸이 2개 이상이고 강조 칸에 detail이 있다(updates에 minor 한 줄)', () => {
  for (const id of ['9-2', '9-3']) assertDiagramDetail(lessonOf(id));
});
