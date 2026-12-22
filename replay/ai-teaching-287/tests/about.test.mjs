// 소개 페이지(app/about, lib/about-text.ts): 해요체, 홈 한 줄 소개와 같은 문장, 세 가지 약속, 연락은 '의견 보내기',
// 지어낸 후기·숫자 없음, 정적 페이지(DB·세션 안 씀).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ABOUT } from '../lib/about-text.ts';
import { UI_TEXT, collectStrings } from '../lib/ui-text.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const FORMAL = /(?:[가-힣]니다|[가-힣]니까|십시오)(?=[.?!()（）]|$)/;
const strings = collectStrings(ABOUT);
const all = strings.join('\n');

test('소개 문구는 모두 해요체다', () => {
  assert.ok(strings.length >= 10);
  assert.deepEqual(strings.filter((s) => FORMAL.test(s.trim())), []);
});

test('홈 한 줄 소개와 소개 페이지 첫 문장이 같다', () => {
  assert.equal(ABOUT.lede, UI_TEXT.home.lede);
  assert.equal(UI_TEXT.home.start, '시작하기');
});

test('세 가지 약속: 내 AI·요금제 맞춤, 노베이스 눈높이, 원리 이해', () => {
  assert.equal(ABOUT.points.length, 3);
  const [ai, level, why] = ABOUT.points.map((p) => [p.heading, ...p.body].join(' '));
  for (const w of ['ChatGPT', 'Claude', 'Gemini', '요금제', '무료']) assert.ok(ai.includes(w), `맞춤 항목에 '${w}'`);
  for (const w of ['비유', '용어사전', '왕초보']) assert.ok(level.includes(w), `눈높이 항목에 '${w}'`);
  assert.match(why, /원리/);
});

test('수준 문장은 실제 동작(본문은 같고 용어 풀이·깊은 설명 칸만 달라짐)대로 말한다', () => {
  // 형식 3 레슨은 수준마다 본문이 같아요. 다른 건 왕초보 용어 풀이(lib/lesson-view.ts V3_TERM_LEVELS)와
  // 소제목 levels('조금 더' 칸)뿐이라 '같은 레슨이 그 깊이로 보여요'라는 말은 맞지 않아요.
  const levelText = ABOUT.points[1].body.join(' ');
  assert.ok(!levelText.includes('같은 레슨이 그 깊이로 보여요'));
  assert.match(levelText, /본문은 모두 같/);
  assert.match(levelText, /용어 풀이/);
  assert.doesNotMatch(levelText, /\d/);
});

test('만든 방식(AI 팀 + 사람 확인)과 연락 방법(의견 보내기)', () => {
  const made = ABOUT.made.body.join(' ');
  assert.match(made, /AI/);
  assert.match(made, /사람이 확인/);
  assert.equal(ABOUT.contact.link, UI_TEXT.header.feedback);
});

test('지어낸 후기·숫자가 없다', () => {
  // 사용자 수·만족도·별점·후기 같은 표현과 퍼센트·'N명' 숫자를 막아요.
  assert.doesNotMatch(all, /후기|만족도|별점|\d+\s*명|\d+\s*%|수강생|추천해요!/);
  assert.doesNotMatch(UI_TEXT.home.lede + UI_TEXT.home.startNote, /\d/);
});

test('소개 페이지는 정적이고 DB·세션을 쓰지 않으며 홈에서 링크된다', () => {
  const page = read('app/about/page.tsx');
  assert.match(page, /force-static/);
  assert.doesNotMatch(page, /lib\/db|lib\/auth|server-session|next\/headers|cookies\(\)/);
  assert.match(page, /HomeStart/);
  assert.match(page, /import \{ FeedbackButton \} from '\.\.\/\.\.\/components\/FeedbackButton'/);
  assert.match(page, /<FeedbackButton entry="inline" className="textlink linkbtn">/, "연락은 의견 시트를 여는 본문 글자 버튼");
  assert.doesNotMatch(page, /#feedback/, '자리만 있던 #feedback 링크는 없음');
  assert.match(read('app/page.tsx'), /href="\/about"/);
});
