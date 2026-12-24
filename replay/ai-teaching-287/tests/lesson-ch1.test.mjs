// 1장 레슨(1-1~1-4)을 '기초 = 짧게' 구성으로 다시 쓴 결과 검사(docs/CONTENT_GUIDE.md '장 성격별 구성').
// - 1-1 초보(beginner) 본문은 확정 본보기(docs/content/LESSON_V3_EXEMPLAR.md)와 글자 그대로 같고, 실수·실습은 본보기에서 골라 남겼어요.
// - 레슨마다 도입 문단 1개, 소제목 1~2개(수준마다 같음), 읽는 시간 3분 이하, 체크 0~1개, 자주 하는 실수 0~2개.
// - 실습은 직접 해 봐야 감이 오는 1-1(파일 올리기)에만 있어요. 도식은 1-3에만 있어요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LessonV3View } from '../app/learn/[lesson]/LessonV3View.ts';
import { LEVELS, isLessonV3, validateLesson } from '../lib/curriculum.ts';
import { glossaryIds } from '../lib/glossary.ts';
import { lessonStyleProblems, v3BodyWarnings, v3StructureProblems } from '../lib/lesson-style.ts';
import { v3MetaLine, v3ReadingMinutes, v3Sections } from '../lib/lesson-view.ts';
import { UI_TEXT } from '../lib/ui-text.ts';
import { loadIconNames } from './helpers/icons.mjs';
import { assertDiagramDetail, updatesBeforeDetail } from './helpers/diagram-detail.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const lessonOf = (id) => JSON.parse(read(`content/lessons/1/${id}.json`));
const IDS = ['1-1', '1-2', '1-3', '1-4'];
const CH1 = IDS.map(lessonOf);
const GLOSSARY = JSON.parse(read('content/glossary.json'));
const GLOSSARY_IDS = glossaryIds(GLOSSARY);
const ICONS = loadIconNames();
const T3 = UI_TEXT.lessonV3;

/** 소제목 블록을 본보기 마크다운 줄로: 문단·강조 한 줄은 그 글 한 줄, 점 목록은 '- ', 단계는 '1. ', 표는 '| … |', 도식 자리는 없음 */
function blockLines(b) {
  if (typeof b === 'string') return [b];
  if (b.type === 'p' || b.type === 'callout') return [b.text];
  if (b.type === 'list') return b.items.map((it) => (typeof it === 'string' ? `- ${it}` : `- **${it.head}** ${it.text}`));
  if (b.type === 'steps') return b.items.map((it, i) => `${i + 1}. ${it}`);
  if (b.type === 'table') return [b.head, ...b.rows].map((r) => `| ${r.join(' | ')} |`);
  return [];
}

/** 수준 하나에 보이는 알게 되는 것·도입·소제목 본문을 확정 본보기와 같은 마크다운 모양으로 만들어요. */
function asExemplarBody(lesson, level) {
  const out = [`**${T3.learn}**`, ...lesson.learn.map((s) => `- ${s}`), '', `**${T3.why}**`, ...lesson.why, ''];
  for (const { section } of v3Sections(lesson, level)) {
    out.push(`**${section.title}**`, ...section.paragraphs.flatMap(blockLines));
    for (const t of section.terms ?? []) out.push(`${t.word}: ${t.plain}`);
    out.push('');
  }
  return out.join('\n');
}

/** 확정 문서의 1-1 본보기에서 한 칸(제목 줄 ~ 다음 굵은 제목 줄 앞)을 줄 목록으로 */
function exemplarDoc() {
  const doc = read('docs/content/LESSON_V3_EXEMPLAR.md');
  const from = doc.indexOf(`**${T3.learn}**`, doc.indexOf('## 확정 본보기: 1-1'));
  const end = doc.indexOf('가장 먼저 의심할 것은?', from);
  assert.ok(from > 0 && end > from, '본보기 블록을 못 찾음');
  return doc.slice(from, end);
}

/** 본보기 본문(알게 되는 것 ~ 마지막 소제목 끝, 빈 줄로 끝남) */
function exemplarBody() {
  const block = exemplarDoc();
  const cut = block.indexOf(`**${T3.mistakes}**`);
  assert.ok(cut > 0, '본보기에 자주 하는 실수 칸이 없음');
  return block.slice(0, cut);
}

/** 본보기 한 칸(머리 줄 다음부터 빈 줄 전까지)의 줄 */
function exemplarListOf(head) {
  const block = exemplarDoc();
  const at = block.indexOf(`**${head}**\n`);
  assert.ok(at >= 0, `본보기에 ${head} 칸이 없음`);
  return block.slice(at + head.length + 5).split('\n\n')[0].split('\n');
}

/**
 * 본보기 줄과 파일 줄을 글자 그대로 맞춰 봐요. 허용하는 차이는 하나뿐이에요:
 * 본보기의 4문장 문단 한 줄을 파일은 문단 둘로 나눠 두므로, 연속한 본문 문단 줄을 공백 하나로 이어 붙여 본보기 줄과 같으면 돼요.
 * 문장 안 공백·문장부호·빈 줄·목록 기호는 그대로 비교해요(공백을 모으지 않아요).
 * 같지 않으면 처음 어긋난 본보기 줄을 돌려줘요(같으면 null).
 */
function exemplarMismatch(exemplar, file) {
  const want = exemplar.split('\n');
  const got = file.split('\n');
  const prose = (x) => x !== '' && !/^(\*\*|- |\d+\. )/.test(x);
  let j = 0;
  for (const line of want) {
    if (j >= got.length) return line;
    let joined = got[j++];
    while (joined !== line && prose(line) && prose(joined) && j < got.length && prose(got[j]) && line.startsWith(`${joined} `)) {
      joined = `${joined} ${got[j++]}`;
    }
    if (joined !== line) return line;
  }
  return j === got.length ? null : `(파일에 남은 줄) ${got[j]}`;
}

test('본보기 비교는 문단 나누기만 허용하고 공백·문장부호 차이는 잡는다', () => {
  const ex = '**제목**\n가요. 나요.\n\n- 목록';
  assert.equal(exemplarMismatch(ex, '**제목**\n가요.\n나요.\n\n- 목록'), null);
  assert.equal(exemplarMismatch(ex, ex), null);
  assert.notEqual(exemplarMismatch(ex, '**제목**\n가요.  나요.\n\n- 목록'), null, '문장 안 공백 두 칸');
  assert.notEqual(exemplarMismatch(ex, '**제목**\n가요, 나요.\n\n- 목록'), null, '문장부호');
  assert.notEqual(exemplarMismatch(ex, '**제목**\n가요. 나요.\n- 목록'), null, '빈 줄 빠짐');
  assert.notEqual(exemplarMismatch(ex, '**제목**\n가요. 나요.\n\n- 목록\n- 더'), null, '줄이 더 있음');
  assert.notEqual(exemplarMismatch(ex, '**제목** 가요. 나요.\n\n- 목록'), null, '제목 줄은 잇지 않아요');
});

test('1-1 초보 본문은 확정 본보기와 글자 그대로 같고, 실수·실습은 본보기 문장에서 골랐다', () => {
  const l = lessonOf('1-1');
  assert.equal(l.title, 'AI에게 파일 주기');
  assert.equal(exemplarMismatch(exemplarBody().trimEnd(), asExemplarBody(l, 'beginner').trimEnd()), null);
  // 자주 하는 실수: 본보기 세 줄 중 자주 겪는 두 줄을 글자 그대로
  const mistakeLines = exemplarListOf(T3.mistakes);
  const got = l.mistakes.map((m) => `- **${m.title}** ${m.body}`);
  assert.equal(got.length, 2);
  for (const line of got) assert.ok(mistakeLines.includes(line), `본보기에 없는 실수: ${line}`);
  // 실습: 본보기 세 단계 그대로
  assert.deepEqual(
    l.practice.steps.map((s, i) => `${i + 1}. ${s}`),
    exemplarListOf(T3.practice),
  );
});

test('1-1 수준별 차이: 왕초보는 서버·PDF 풀이 한 줄씩, 본문은 수준마다 같다(조금 더 소제목 없음)', () => {
  const l = lessonOf('1-1');
  const words = v3Sections(l, 'beginner0').flatMap((s) => (s.section.terms ?? []).map((t) => t.word));
  assert.deepEqual(words, ['서버', 'PDF']);
  const b0 = asExemplarBody(l, 'beginner0').split('\n');
  const b = asExemplarBody(l, 'beginner').split('\n');
  assert.deepEqual(
    b0.filter((x) => !/^(서버|PDF): /.test(x)),
    b,
  );
  for (const lv of ['intermediate', 'advanced']) assert.equal(asExemplarBody(l, lv), asExemplarBody(l, 'beginner'), lv);
});

test('1장 네 레슨은 형식 3이고 스키마·분량·구조·금지 표현 검사를 통과한다(id·제목 그대로)', () => {
  assert.deepEqual(
    CH1.map((l) => [l.id, l.title]),
    [
      ['1-1', 'AI에게 파일 주기'],
      ['1-2', '내 대화는 어디에 저장되나요'],
      ['1-3', 'AI는 어디서 돌아가나요'],
      ['1-4', '클라우드와 올려도 되는 것'],
    ],
  );
  for (const l of CH1) {
    assert.equal(l.format, 3, l.id);
    assert.ok(isLessonV3(l), l.id);
    assert.deepEqual(validateLesson(l, GLOSSARY_IDS, ICONS), [], l.id);
    assert.deepEqual(lessonStyleProblems(l), [], l.id);
    assert.deepEqual(v3StructureProblems(l), [], l.id);
    assert.deepEqual(v3BodyWarnings(l), [], `${l.id}: 본문 문단 120자·2문장 이하`);
    for (const key of ['summary', 'byLevel', 'diagram']) assert.equal(l[key], undefined, `${l.id}: ${key} 없음`);
  }
});

test('기초 = 짧게: 도입 1문단, 소제목 1~2개(수준마다 같음), 읽는 시간 3분 이하, 체크 0~1개, 실수 0~2개', () => {
  for (const l of CH1) {
    assert.equal(l.why.length, 1, `${l.id}: 도입 문단 하나`);
    assert.ok(l.sections.length >= 1 && l.sections.length <= 2, `${l.id}: 소제목 ${l.sections.length}개`);
    assert.ok(l.sections.every((s) => !s.levels), `${l.id}: 조금 더 소제목 없음`);
    for (const lv of LEVELS) assert.equal(v3Sections(l, lv).length, l.sections.length, `${l.id} ${lv}`);
    const min = v3ReadingMinutes(l);
    assert.ok(min <= 3, `${l.id}: 읽는 데 ${min}분`);
    assert.match(v3MetaLine(l, '1장'), new RegExp(`읽는 데 ${min}분`));
    assert.ok(l.quiz.length <= 1, `${l.id}: 체크 ${l.quiz.length}개`);
    assert.ok(l.mistakes.length <= 2, `${l.id}: 실수 ${l.mistakes.length}개`);
  }
  // 체크는 흔한 오해('지우면 괜찮다')를 잡는 1-4에만 하나, 상황 판단 문제로
  assert.deepEqual(
    CH1.map((l) => l.quiz.length),
    [0, 0, 0, 1],
  );
  const q = lessonOf('1-4').quiz[0];
  assert.equal(q.kind, 'situation');
  assert.equal(q.choices.length, 3);
  assert.ok(q.why.length >= 80, '해설에 오답 이유까지');
  assert.match(q.choices.join('|'), /지울 거라/);
});

test('도식은 1-3에만, 첫 소제목 안에 하나(요청 → 서버 → 응답 흐름)', () => {
  for (const l of CH1) {
    const n = l.sections.filter((s) => s.diagram).length;
    assert.equal(n, l.id === '1-3' ? 1 : 0, `${l.id}: 도식 ${n}개`);
  }
  const s = lessonOf('1-3').sections[0];
  assert.equal(s.diagram.kind, 'flow');
  assert.deepEqual(
    s.diagram.nodes.map((n) => n.label),
    ['내 폰·컴퓨터', '요청', '서버', '응답'],
  );
  assert.ok(s.paragraphs.some((b) => b.type === 'diagram'), '도식 자리 블록');
});

test('1장 용어: 왕초보 용어 풀이는 레슨마다 있고, 낱말은 용어사전과 레슨 terms에 있다', () => {
  const byWord = new Map(GLOSSARY.map((t) => [t.word, t]));
  for (const l of CH1) {
    assert.ok(v3Sections(l, 'beginner0').some((s) => s.section.terms?.length), `${l.id}: 왕초보 용어 풀이 있음`);
    for (const s of l.sections)
      for (const t of s.terms ?? []) {
        const g = byWord.get(t.word);
        assert.ok(g, `${l.id}: 용어사전에 '${t.word}' 없음`);
        assert.ok(l.terms.includes(g.id), `${l.id}: terms에 '${g.id}' 없음`);
      }
  }
  for (const id of ['pdf', 'account', 'backup']) assert.equal(GLOSSARY.find((t) => t.id === id)?.module, 1, id);
});

// 1-3의 두 단계 실습(내 AI의 모델 이름 찾기)은 화면 검사(scripts/screens — '내 AI' 시트 흐름·두 AI 탭)가 여는 실습 칸이라 남겨요.
test('1장 실습은 1-1(파일 올리기)과 1-3(모델 이름 찾기, 두 단계)에만: 무료로 되고 확인할 것이 있다', () => {
  for (const id of ['1-2', '1-4']) assert.equal(lessonOf(id).practice, undefined, `${id}: 실습 없음`);
  for (const id of ['1-1', '1-3']) {
    const p = lessonOf(id).practice;
    assert.ok(p.steps.length >= 2 && p.steps.length <= 3, id);
    assert.ok(p.check.trim().length > 0, id);
    assert.equal(p.minPlan, 'free', id);
  }
  assert.equal(lessonOf('1-3').practice.steps.length, 2);
  // '안 써봄' 가입 안내는 1장 첫 실습(1-1)에만
  assert.equal(lessonOf('1-1').practice.byAi?.none?.via, 'chatgpt');
  assert.equal(lessonOf('1-3').practice.byAi, undefined);
});

test('1장 네 레슨은 모든 수준에서 형식 3 화면으로 그려지고, 비어 있는 칸(실수·목차)은 그리지 않는다', () => {
  for (const l of CH1) {
    for (const lv of LEVELS) {
      const html = renderToStaticMarkup(h(LessonV3View, { lesson: l, level: lv }));
      assert.ok(!html.includes(T3.learn) && !html.includes(T3.why), `${l.id} ${lv}: 이름표 없음`);
      assert.equal(html.includes('class="v3-toc"'), l.sections.length >= 2, `${l.id} ${lv}: 목차는 소제목 2개 이상일 때만`);
      assert.equal(html.includes(`id="mistakes-title">${T3.mistakes}<`), l.mistakes.length > 0, `${l.id} ${lv}: 실수 칸`);
      for (const cls of ['class="lede"', 'class="sum"', 'class="note"']) assert.ok(!html.includes(cls), `${l.id} ${lv}: ${cls}`);
      assert.equal(html.includes('v3-terms'), lv === 'beginner0', `${l.id} ${lv}: 용어 풀이는 왕초보만`);
    }
  }
});

test('1장 updates: 짧게 다시 정리한 minor 기록(2026-12-06), 예전 기록은 그대로', () => {
  for (const l of CH1) {
    const last = updatesBeforeDetail(l).at(-1);
    assert.deepEqual([last.date, last.level], ['2026-12-06', 'minor'], l.id);
    assert.ok(last.note.includes('배우는 내용은 그대로예요'), l.id);
    assert.equal(last.summary, undefined, l.id);
    assert.equal(l.updates.filter((u) => u.level === 'major' && u.note.includes('형식 3 개편(진도 유지)')).length, 1, l.id);
  }
});

// 도식 칸을 누르면 보이는 설명(detail): 레슨 본문을 읽고 칸마다 한 단계 자세한 장면을 적었어요.
test('1-3: 이 레슨 도식은 detail 칸이 2개 이상이고 강조 칸에 detail이 있다(updates에 minor 한 줄)', () => {
  for (const id of ['1-3']) assertDiagramDetail(lessonOf(id));
});
